-- Execute depois de 04 e 05 no banco tuxtech.
ALTER TABLE tx_wa_conversations ADD COLUMN IF NOT EXISTS queue_name TEXT NOT NULL DEFAULT 'Comercial';
CREATE INDEX IF NOT EXISTS tx_wa_queue_idx ON tx_wa_conversations(queue_name,status);
CREATE TABLE IF NOT EXISTS tx_wa_surveys (
 id BIGSERIAL PRIMARY KEY,
 conversation_id BIGINT NOT NULL REFERENCES tx_wa_conversations(id) ON DELETE CASCADE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 sent_at TIMESTAMPTZ,
 response_message_id TEXT,
 rating SMALLINT CHECK (rating IN (1,2,3)),
 responded_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS tx_wa_surveys_pending_idx ON tx_wa_surveys(conversation_id) WHERE responded_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS tx_wa_surveys_response_idx ON tx_wa_surveys(response_message_id) WHERE response_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS tx_wa_surveys_conversation_idx ON tx_wa_surveys(conversation_id,created_at DESC);
CREATE TABLE IF NOT EXISTS tx_wa_contacts (
 id BIGSERIAL PRIMARY KEY,
 instance_name TEXT NOT NULL,
 phone TEXT NOT NULL,
 full_name TEXT NOT NULL DEFAULT '',
 email TEXT NOT NULL DEFAULT '',
 instagram TEXT NOT NULL DEFAULT '',
 facebook TEXT NOT NULL DEFAULT '',
 linkedin TEXT NOT NULL DEFAULT '',
 other_social TEXT NOT NULL DEFAULT '',
 notes TEXT NOT NULL DEFAULT '',
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(instance_name,phone)
);
CREATE TABLE IF NOT EXISTS tx_wa_contact_attachments (
 id BIGSERIAL PRIMARY KEY,
 contact_id BIGINT NOT NULL REFERENCES tx_wa_contacts(id) ON DELETE CASCADE,
 filename TEXT NOT NULL,
 mimetype TEXT NOT NULL,
 content BYTEA NOT NULL,
 bytes INTEGER NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS tx_wa_contact_attachments_contact_idx ON tx_wa_contact_attachments(contact_id,created_at DESC);
