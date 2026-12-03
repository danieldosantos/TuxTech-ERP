ALTER TABLE tx11_whatsapp_instances ADD COLUMN IF NOT EXISTS evolution_token text;
ALTER TABLE tx11_whatsapp_instances ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
