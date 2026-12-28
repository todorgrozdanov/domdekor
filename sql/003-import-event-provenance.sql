ALTER TABLE shipment_event ADD COLUMN IF NOT EXISTS event_time_known boolean NOT NULL DEFAULT true;
ALTER TABLE payment_event ADD COLUMN IF NOT EXISTS event_time_known boolean NOT NULL DEFAULT true;
-- Old aggregate import snapshots did not contain actual event timestamps.
UPDATE shipment_event e SET event_time_known=false,at=COALESCE(b.applied_at,e.at)
 FROM shipment s,shop_order o,import_row r,import_batch b
 WHERE e.shipment_id=s.id AND s.order_id=o.id AND r.target_id=o.id AND r.entity_type='order'
 AND r.batch_id=b.id AND b.status='APPLIED' AND e.note LIKE 'Проверена историска состојба од увоз %'
 AND e.event_time_known AND e.at=o.created_at;
UPDATE payment_event e SET event_time_known=false,at=COALESCE(b.applied_at,e.at)
 FROM payment p,shop_order o,import_row r,import_batch b
 WHERE e.payment_id=p.id AND p.order_id=o.id AND r.target_id=o.id AND r.entity_type='order'
 AND r.batch_id=b.id AND b.status='APPLIED' AND e.at=o.created_at AND e.event_time_known;
INSERT INTO schema_migration(version) VALUES(3) ON CONFLICT DO NOTHING;
