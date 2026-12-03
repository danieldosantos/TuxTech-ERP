CREATE TABLE IF NOT EXISTS tx11_attendance_sessions(
 id bigserial PRIMARY KEY, company_id bigint NOT NULL REFERENCES tx11_companies(id),
 conversation_id bigint NOT NULL REFERENCES tx_wa_conversations(id) ON DELETE CASCADE,
 started_at timestamptz, closed_at timestamptz, complete boolean NOT NULL DEFAULT true,
 final_queue text, final_user_id bigint
);
CREATE UNIQUE INDEX IF NOT EXISTS tx11_attendance_session_open ON tx11_attendance_sessions(conversation_id) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS tx11_attendance_session_period ON tx11_attendance_sessions(company_id,closed_at);
CREATE TABLE IF NOT EXISTS tx11_attendance_segments(
 id bigserial PRIMARY KEY, session_id bigint NOT NULL REFERENCES tx11_attendance_sessions(id) ON DELETE CASCADE,
 queue_name text NOT NULL, user_id bigint, started_at timestamptz NOT NULL, ended_at timestamptz
);
CREATE INDEX IF NOT EXISTS tx11_attendance_segments_session ON tx11_attendance_segments(session_id);
ALTER TABLE tx_wa_surveys ADD COLUMN IF NOT EXISTS attendance_session_id bigint REFERENCES tx11_attendance_sessions(id) ON DELETE SET NULL;
ALTER TABLE tx_wa_surveys ADD COLUMN IF NOT EXISTS queue_snapshot text;
ALTER TABLE tx_wa_surveys ADD COLUMN IF NOT EXISTS user_snapshot bigint;
CREATE OR REPLACE FUNCTION tx11_track_attendance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cid bigint; sid bigint; instant timestamptz:=clock_timestamp();
BEGIN
 SELECT company_id INTO cid FROM tx11_whatsapp_instances WHERE instance_name=NEW.instance_name;
 IF cid IS NULL THEN RETURN NEW; END IF;
 SELECT id INTO sid FROM tx11_attendance_sessions WHERE conversation_id=NEW.id AND closed_at IS NULL FOR UPDATE;
 IF TG_OP='INSERT' OR (TG_OP='UPDATE' AND OLD.status='encerrada' AND NEW.status<>'encerrada') THEN
  IF NEW.status<>'encerrada' AND sid IS NULL THEN
   INSERT INTO tx11_attendance_sessions(company_id,conversation_id,started_at) VALUES(cid,NEW.id,instant) RETURNING id INTO sid;
   INSERT INTO tx11_attendance_segments(session_id,queue_name,user_id,started_at) VALUES(sid,NEW.queue_name,NEW.responsible_user_id,instant);
  END IF;
 ELSIF TG_OP='UPDATE' AND OLD.status<>'encerrada' THEN
  IF sid IS NULL THEN
   INSERT INTO tx11_attendance_sessions(company_id,conversation_id,complete) VALUES(cid,NEW.id,false) RETURNING id INTO sid;
   INSERT INTO tx11_attendance_segments(session_id,queue_name,user_id,started_at) VALUES(sid,OLD.queue_name,OLD.responsible_user_id,instant);
  END IF;
  IF NEW.status='encerrada' THEN
   UPDATE tx11_attendance_segments SET ended_at=instant WHERE session_id=sid AND ended_at IS NULL;
   UPDATE tx11_attendance_sessions SET closed_at=instant,final_queue=OLD.queue_name,final_user_id=OLD.responsible_user_id WHERE id=sid;
  ELSIF NEW.queue_name IS DISTINCT FROM OLD.queue_name OR NEW.responsible_user_id IS DISTINCT FROM OLD.responsible_user_id THEN
   UPDATE tx11_attendance_segments SET ended_at=instant WHERE session_id=sid AND ended_at IS NULL;
   INSERT INTO tx11_attendance_segments(session_id,queue_name,user_id,started_at) VALUES(sid,NEW.queue_name,NEW.responsible_user_id,instant);
  END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tx11_attendance_tracking ON tx_wa_conversations;
CREATE TRIGGER tx11_attendance_tracking AFTER INSERT OR UPDATE OF status,queue_name,responsible_user_id ON tx_wa_conversations FOR EACH ROW EXECUTE FUNCTION tx11_track_attendance();
CREATE OR REPLACE FUNCTION tx11_snapshot_survey() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 SELECT id,final_queue,final_user_id INTO NEW.attendance_session_id,NEW.queue_snapshot,NEW.user_snapshot
 FROM tx11_attendance_sessions WHERE conversation_id=NEW.conversation_id AND closed_at IS NOT NULL ORDER BY closed_at DESC,id DESC LIMIT 1;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tx11_survey_snapshot ON tx_wa_surveys;
CREATE TRIGGER tx11_survey_snapshot BEFORE INSERT ON tx_wa_surveys FOR EACH ROW EXECUTE FUNCTION tx11_snapshot_survey();
