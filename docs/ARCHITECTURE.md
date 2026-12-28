# Architecture

DomDekor is a standalone application with one React frontend, one NestJS API
and a PostgreSQL database. The application serves the built frontend and API
from the same origin; it does not depend on the parent LayerLocal application.

```mermaid
flowchart LR
    Visitor[Guest or customer] --> React[React storefront]
    Operator[Administrator] --> React
    React --> API[NestJS HTTP API]
    API --> Catalog[Catalog and persistent carts]
    API --> Orders[Orders, payments and shipments]
    API --> Access[Accounts, sessions and recovery]
    API --> Import[Validated import and reports]
    API --> Media[Validated product images]
    Catalog --> DB[(PostgreSQL)]
    Orders --> DB
    Access --> DB
    Import --> DB
    Media --> DB
```

## Domain responsibilities

| Service | Responsibility |
| --- | --- |
| `AccessService` | Password hashing, sessions, CSRF, account/profile management and verified password recovery. |
| `CatalogService` | Products/variants, inventory maintenance, persistent carts and manual stock-aware recommendation rules. |
| `OrderService` | Atomic checkout, immutable order snapshots, reservations, COD events, shipment state transitions, tracking, cancellation and returns. |
| `ImportService` | CSV/JSON preview, row validation, stable source keys, owner approval and transactional import. |
| `ReportService` | Operational reports and the six-month business-goal comparison. |
| `MediaService` | Image validation, metadata removal, WebP encoding and PostgreSQL storage. |
| `Database` | Connections, UTC sessions, numbered schema initialization and transaction boundaries. |

## Integrity boundaries

- Checkout locks relevant stock records and saves the order, reservation,
  unpaid obligation and initial shipment in one transaction. A request key
  prevents duplicate submissions; an error leaves the cart available.
- Physical stock, reserved stock and damaged stock are separate. Handover
  issues physical stock; cancellation releases reservations; a return restores
  stock only after inspection.
- Delivery, reported collection and received funds have independent state and
  immutable event records. Duplicate financial proof references are rejected.
- Guests access an order using its private code. Only the hash is stored;
  codes are unique, code-only lookup accepts lowercase input, and repeated
  invalid access attempts are limited. Accounts can also access their own
  order history. Administrative operations require an active admin role.
- Historical contact/address/price snapshots are retained when a customer or
  product changes. Imports preserve provenance; unknown historical event
  times are not treated as measured delivery durations.

## Runtime and operational boundaries

The shop has no payment gateway, automatic courier API or email transport.
Operators enter fictional fulfillment and financial events for the demo.
Images live in PostgreSQL and are covered by database backup verification.
The public source repository contains no customer database or deploy secrets.

The app is currently verified as one API process. Scaling to multiple instances
requires shared rate limits and deployment-specific proxy configuration.
Public deployment also needs HTTPS, persistent private PostgreSQL and tested
backup/restore procedures; see [DEPLOYMENT.md](../DEPLOYMENT.md).

For the requirement-by-requirement mapping, see
[DFD_COVERAGE.md](DFD_COVERAGE.md) and [FINAL_SYSTEM_AUDIT.md](FINAL_SYSTEM_AUDIT.md).
