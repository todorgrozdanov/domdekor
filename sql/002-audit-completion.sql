CREATE TABLE IF NOT EXISTS media(id uuid PRIMARY KEY,body bytea NOT NULL,mime text NOT NULL CHECK(mime='image/webp'),created_by int REFERENCES account(id),created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS password_recovery(id serial PRIMARY KEY,email text NOT NULL,account_id int REFERENCES account(id),status text NOT NULL DEFAULT 'REQUESTED' CHECK(status IN ('REQUESTED','ISSUED','USED')),token_hash text UNIQUE,expires_at timestamptz,created_at timestamptz NOT NULL DEFAULT now(),issued_by int REFERENCES account(id),proof text);
ALTER TABLE shipment ADD COLUMN IF NOT EXISTS initial_eta date;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='order_positive_amounts') THEN
  ALTER TABLE shop_order ADD CONSTRAINT order_positive_amounts CHECK(total>=0 AND delivery_fee>=0);
 END IF;
END $$;
INSERT INTO schema_migration(version) VALUES(2) ON CONFLICT DO NOTHING;
