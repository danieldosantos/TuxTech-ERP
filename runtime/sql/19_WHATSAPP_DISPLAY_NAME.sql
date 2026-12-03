ALTER TABLE tx11_whatsapp_instances ADD COLUMN IF NOT EXISTS display_name text;
ALTER TABLE tx11_whatsapp_instances ADD COLUMN IF NOT EXISTS display_revision integer NOT NULL DEFAULT 0;
