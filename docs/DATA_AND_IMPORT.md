# Data and migration contract

Schema: `sql/001-schema.sql`; PostgreSQL foreign keys, checks, unique keys and indexes are applied idempotently at startup and recorded through migrations 1–4. Do not point it at LayerLocal or an unrelated database. Data is persisted in PostgreSQL; the old SQLite file is not read or rewritten.

The D1–D10 mapping is documented in `DFD_COVERAGE.md`. Full delivery states: PREPARING → SHIPPED → IN_TRANSIT / OUT_FOR_DELIVERY → DELIVERED; DELIVERY_FAILED permits another transit/delivery attempt or RETURNING. SHIPPED/transit/delivery-failed/delivered can request RETURNING. Physical inspection changes RETURNING → RETURNED; PREPARING alone can cancel. Tracking closes only on DELIVERED, RETURNED or CANCELED with no open process. Closed tracking accepts no further status change. A partial return records returned_qty and keeps the remaining product value plus delivery due; a complete return cancels delivery due in this demo. Historic original totals never change.

Import JSON shape:

```json
{
  "rows": [
    {
      "entity": "product",
      "sourceKey": "legacy-SKU-001",
      "payload": {
        "sku": "DD-IMP-001",
        "name": "Декоративен сад",
        "category": "Украси",
        "price": 850,
        "onHand": 8,
        "damaged": 1,
        "color": "крем",
        "size": "мала",
        "image_url": "/static/planter.svg",
        "active": true
      }
    },
    {
      "entity": "customer",
      "sourceKey": "legacy-C-001",
      "payload": {
        "name": "Демо Купувач",
        "phone": "070123456",
        "email": "legacy@example.test",
        "city": "Скопје",
        "street": "Демо 10",
        "postal": "1000"
      }
    },
    {
      "entity": "order",
      "sourceKey": "legacy-O-001",
      "payload": {
        "customer": {
          "name": "Демо Купувач",
          "phone": "070123456",
          "city": "Скопје",
          "street": "Демо 10",
          "postal": "1000"
        },
        "createdAt": "2026-11-01T12:00:00Z",
        "shipment": "PREPARING",
        "deliveryFee": 150,
        "items": [{ "sku": "DD-IMP-001", "qty": 2, "unitPrice": 800 }],
        "received": 0,
        "reported": 0,
        "refunded": 0
      }
    }
  ]
}
```

`product` rows import product+variant+current physical stock, matching an existing SKU when present. Existing reservations are preserved and may not exceed new physical stock minus damaged. Product source keys must remain linked to the same SKU. `customer` imports an unregistered customer/address, never an account. `order` stores historical prices/contact/address and reconciles the corresponding unpaid/received/refunded amounts. PREPARING orders create active reservations; historical shipped/delivered/returned stock is already reflected in the imported **current** physical count and is not issued/restocked a second time. Imported customers/orders have no online account ownership; an admin can read them. No plaintext guest tokens are imported or disclosed.

Order shipment values: PREPARING, SHIPPED, IN_TRANSIT, OUT_FOR_DELIVERY, DELIVERY_FAILED, DELIVERED, RETURNING, CANCELED, RETURNED. Optional `returnedQty` per line must be within qty; optional `trackingNo`, `eta`, `received`, `reported`, `refunded`. Any historical financial amount needs a nonempty `proofRef`; received/reported cannot exceed original total and refunded cannot exceed received. Received and refunded are cumulative source amounts and are stored as import events with the original date. A CANCELED order has zero due; a RETURNED order's due reflects remaining items. Imported source timestamps are preserved; unknown transition history is not reconstructed or invented.

CSV supports a simple product header `entity,sourceKey,sku,name,category,price,onHand,damaged,color,size,image_url,active`; optional fields may be empty. For nested customer/order payloads use columns `entity,sourceKey,payload`, with `payload` containing CSV-quoted JSON. The parser supports BOM and quoted fields. Export at most 300 rows per batch. Preview never changes live catalog/orders. Validation includes required data, amounts, quantities, duplicates and known/referenced SKUs; approval revalidates current stock inside the transaction. Failed approval rolls back every live change and leaves the batch checked for correction/re-export.

The same JSON/CSV-normalized package hash maps to one batch. Once applied, reapplication is refused. Changed batches cannot reinsert already-applied customer/order source keys. Clean duplicates manually in the export before preview; source keys should come from the original owner record IDs. Totals/counts in the preview are checked by the owner; the UI records explicit approval and target IDs.

Before application a business-data snapshot is stored privately with the batch and is downloadable by admin. This is a readable pre-import audit snapshot, not a substitute for a full PostgreSQL backup. Before a real migration create a PostgreSQL `pg_dump -Fc`, restore it into a **separate** validation database, compare row counts/order totals/reservations/payments, and approve transfer only after verification. Rollback during failed apply is automatic; rollback after successful apply uses the verified database backup in a separate environment and must account for later orders. Never overwrite a live database blindly. Preserve source exports and obtain the owner's approval for any manual correction.

## Audited additions

`customerSourceKey` optionally references a customer row in the same approved package or an earlier applied package. Multiple orders retain that customer identity. An admin can link that unregistered history to a registered customer only after an explicit identity/ownership verification; order contact/address/price snapshots are never rewritten. Email equality alone does not grant access.

Products accept a previously uploaded `/api/media/UUID` as `image_url` (or `imageUrl`), or `imageData` containing owner-provided JPEG/PNG/WebP bytes in base64. Actual bytes are decoded, checked and re-encoded with metadata removed; media is in PostgreSQL and included in a full dump. The upload endpoint supports up to 5 MB; inline import is constrained by the overall 1 MB JSON request limit. The Python cleaner can embed local pictures up to 500 kB; upload larger photos first and use the returned URL.

CSV descriptions are preserved; product/order SKUs are trimmed and uppercased consistently. Preview checks aggregate PREPARING reservations against imported/current physical stock. `closed=true` is only valid for terminal shipments. Returned quantities require RETURNED. Historical `reportedAt`, `receivedAt`, `refundedAt`, `shipmentAt` can supply actual event dates; if missing, the import records its observation time with `event_time_known=false`. Those unknown times do not generate zero-day/on-time delivery performance. Original order creation dates/prices remain unchanged.

Python pre-cleaning workflow: `python tools/prepare-import.py OWNER_EXPORT.csv data/clean-import.json --images-dir OWNER_PHOTO_FOLDER`. It writes a separate normalized output and `.check.json`, removes identical duplicate source keys, flags conflicting ones, normalizes known city/phone/SKU fields and never imports into the database itself. Review the report, then stage/approve the resulting file through Admin / Import. Original exports are not overwritten.
