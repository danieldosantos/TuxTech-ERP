BEGIN;
ALTER TABLE tx_wa_messages ADD COLUMN IF NOT EXISTS sender_name text;
ALTER TABLE tx_wa_messages ADD COLUMN IF NOT EXISTS media jsonb NOT NULL DEFAULT '{}'::jsonb;
COMMIT;
