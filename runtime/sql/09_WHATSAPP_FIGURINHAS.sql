CREATE TABLE IF NOT EXISTS tx11_stickers (
 id bigserial PRIMARY KEY,
 company_id bigint NOT NULL REFERENCES tx11_companies(id),
 name text NOT NULL,
 content bytea NOT NULL,
 sha256 text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(company_id,sha256)
);
