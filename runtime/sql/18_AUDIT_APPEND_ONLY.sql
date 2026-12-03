-- Application history is append-only. DB owners can still change database policy.
CREATE OR REPLACE FUNCTION tx11_guard_audit_history() RETURNS trigger AS $$
BEGIN
 IF OLD.type='audit' THEN
  RAISE EXCEPTION 'Historico de auditoria nao pode ser alterado ou excluido';
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS tx11_audit_append_only ON tx11_records;
CREATE TRIGGER tx11_audit_append_only BEFORE UPDATE OR DELETE ON tx11_records
FOR EACH ROW EXECUTE FUNCTION tx11_guard_audit_history();
CREATE INDEX IF NOT EXISTS tx11_audit_company_id ON tx11_records(company_id,id DESC) WHERE type='audit';
