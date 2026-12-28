CREATE UNIQUE INDEX IF NOT EXISTS shop_order_tracking_code_unique ON shop_order(token_hash);
INSERT INTO schema_migration(version) VALUES(4) ON CONFLICT DO NOTHING;
