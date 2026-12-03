
-- TuxTech WhatsApp: executar uma vez em tuxtech; preserva dados existentes.

CREATE TABLE IF NOT EXISTS tx_wa_conversations (
 id BIGSERIAL PRIMARY KEY,
 instance_name TEXT NOT NULL,
 remote_jid TEXT NOT NULL,
 phone TEXT,
 display_name TEXT,
 client_id BIGINT REFERENCES tx_clients(id) ON DELETE SET NULL,
 status TEXT NOT NULL DEFAULT 'aberta' CHECK(status IN ('aberta','em_negociacao','aguardando_cliente','encerrada')),
 last_message_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(instance_name,remote_jid)
);
CREATE TABLE IF NOT EXISTS tx_wa_messages (
 id BIGSERIAL PRIMARY KEY,
 conversation_id BIGINT NOT NULL REFERENCES tx_wa_conversations(id) ON DELETE CASCADE,
 external_id TEXT NOT NULL,
 direction TEXT NOT NULL CHECK(direction IN ('entrada','saida')),
 message_type TEXT NOT NULL DEFAULT 'texto',
 content TEXT NOT NULL DEFAULT '',
 sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(conversation_id,external_id)
);
CREATE INDEX IF NOT EXISTS tx_wa_msg_by_conversation ON tx_wa_messages(conversation_id,sent_at DESC);
CREATE INDEX IF NOT EXISTS tx_wa_conversations_recent ON tx_wa_conversations(last_message_at DESC);
