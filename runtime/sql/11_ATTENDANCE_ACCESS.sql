ALTER TABLE tx_wa_conversations ADD COLUMN IF NOT EXISTS responsible_user_id bigint;
CREATE INDEX IF NOT EXISTS tx_wa_conversations_responsible ON tx_wa_conversations(instance_name,queue_name,responsible_user_id);
