# DomDekor · ДомДекор

[![CI](https://github.com/todorgrozdanov/domdekor/actions/workflows/ci.yml/badge.svg)](https://github.com/todorgrozdanov/domdekor/actions/workflows/ci.yml)

A Macedonian decor webshop built with **React, NestJS and PostgreSQL** for FINKI
ADIS Homework 3. The implementation follows the findings, data model and all
**17 DFD level-2 processes** from Homework 1–2: one shop, one warehouse in
Skopje, MKD, delivery within North Macedonia and cash on delivery.

**Repository:** https://github.com/todorgrozdanov/domdekor  
**Live demo:** https://domdekor.onrender.com  
Hosted on Render with private PostgreSQL. The free web service can take about a
minute to wake after inactivity; its free database expires on **27 January 2027**.
The owner must arrange continued hosting or export the data before that date.

![DomDekor cart and complementary recommendation](screenshots/01-cart.png)

## Features

- Catalog/product details, search/category filters, variant stock and complementary suggestions.
- Guest cart via hashed HttpOnly cookie, or persistent account cart. Explicit accept/skip; never automatic additions.
- Registration, login/logout, own profile/address, own order history; role-based administrative access.
- Checkout validates contact/address, current tariff/prices and stock, then saves order, snapshots, reservations, unpaid COD obligation and PREPARING shipment in one PostgreSQL transaction. A request key prevents duplicate orders; row locks prevent overselling. New guest tracking codes contain 6 uppercase Latin letters/digits, generated using browser cryptographic randomness. Tracking requires only the code, not the order number (`POST /api/tracking`); lowercase input is accepted. Codes are stored **hashed only**, uniquely indexed, and never placed in URLs. Existing longer codes remain valid. Thirty failed tracking/access checks per IP in 15 minutes trigger HTTP 429 (single-process in-memory limiter; use a shared limiter for multi-instance production). A collision preserves the cart and prompts another confirmation with a fresh code.
- Guest/owner tracking, cancellation before handover, return request after handover.
- Admin product/variant maintenance and deactivation, physical stock receipt/correction/damage/repair, stock event history, recommendation-rule maintenance.
- Admin shipment handover, tracking/ETA, legal status transitions, failed attempt and retry, physical return inspection, good/damaged quantities and closing tracking. Handover issues physical stock and ends the reservation; cancellation only releases it; return restores stock only after inspection.
- COD obligation, separately reported collection, received funds with proof, partial receipts, refunds after cancellation/return, immutable payment events and duplicate-proof protection. Shipment status never automatically marks money received.
- JSON/CSV import preview, row errors, stable source keys, deduplication, explicit approval, atomic application and downloadable pre-import business-data snapshot. Products, buyers and historical/open orders with reserved stock and payment reconciliation are supported. Followers do not become accounts.
- Seven operational reports plus a six-month goals report with period/baseline controls and CSV: sales/AOV, recommendations, orders, stock, delivery, COD reconciliation and incidents. Confirmed baseline settings support the +10% AOV and −70% incident-share goals; missing/unverified baselines show no invented progress.
- Account role/active controls, session revocation, password change and verified recovery, protected imported-history linking, delivery/baseline settings and administrative audit history.
- Actual JPG/PNG/WebP upload/import, checked/re-encoded with metadata removed; image bytes are persisted in PostgreSQL backups.

See the [complete Homework 1–2 audit](docs/FINAL_SYSTEM_AUDIT.md), [DFD coverage](docs/DFD_COVERAGE.md), [data model and import format](docs/DATA_AND_IMPORT.md) and [test evidence](docs/TESTING.md).


## Quick start

### Requirements

- Node.js **24** recommended (`.nvmrc`); minimum 22.12, with npm.
- PostgreSQL with an empty, dedicated database. Native checks use PostgreSQL 18;
  CI also checks PostgreSQL 16.
- Python **3.10+** for import preparation and its integration check. The web
  application itself does not need Python.

### Native setup

```bash
git clone https://github.com/todorgrozdanov/domdekor.git
cd domdekor
npm ci
```

Copy `.env.example` to `.env` (`cp .env.example .env` on macOS/Linux or
`Copy-Item .env.example .env` in PowerShell). Create an empty `domdekor` database
and set `DATABASE_URL` to its connection string. Choose your own initial admin
password of at least 12 characters; the example values are placeholders.

```bash
npm run build
npm start
```

Open **http://localhost:8030**. The API serves the compiled React app and API
from one origin. Startup applies numbered SQL migrations and seeds a fictional
catalog only when the catalog is empty. Existing records and admin passwords
are retained across restarts.

### Docker Compose

Set `POSTGRES_PASSWORD` to a URL-safe random secret and
`DEMO_ADMIN_PASSWORD` to a separate strong value in `.env`, then run:

```bash
docker compose up --build
```

The app is available on `http://localhost:8030`; PostgreSQL has no public host
port and uses a persistent volume. Docker configuration is included; local
validation was performed natively because Docker Engine was unavailable.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Dedicated PostgreSQL connection string; required for native startup. |
| `PORT` | API/web port; defaults to `8030`. |
| `HOST` | Defaults to `127.0.0.1`; set `0.0.0.0` for a container or host that requires it. |
| `PUBLIC_ORIGIN` | Exact browser origin, without a trailing slash. |
| `COOKIE_SECURE` | `false` for local HTTP; `true` behind public HTTPS. |
| `TRUST_PROXY_HOPS` | `0` locally; verified proxy hop count (`1` for the Render Blueprint). |
| `DEMO_ADMIN_EMAIL` | Optional initial administrator email. |
| `DEMO_ADMIN_PASSWORD` | Optional initial admin password; 12+ characters, only used if the account is absent. |
| `POSTGRES_PASSWORD` | Database password used by Compose. |
| `TEST_DATABASE_URL` | Connection to an isolated test PostgreSQL instance; role needs `CREATEDB`. |
| `PG_BIN` | Optional folder containing matching `pg_dump` and `pg_restore` tools. |

Remove the admin seed password from the deployed environment after initial
provisioning. Never commit `.env`, customer data or database dumps.

## Walkthrough

1. Browse the catalog and add a vase to the cart.
2. Accept or skip a stock-aware complementary candleholder; additions are explicit.
3. Continue as a guest or sign in, enter fictional domestic contact/address
   details and confirm cash on delivery.
4. Save the six-character tracking code shown on the confirmation. Tracking
   requires only this code, with no order-number field; lowercase input works.
5. As administrator, prepare and hand over the shipment, record delivery events
   and reconcile reported collection with received money separately.

For return handling, request a return, inspect received good/damaged quantities,
record a fictional refund and close tracking. Delivery status never silently
marks a payment received. Default delivery prices are 150 MKD for Skopje and
200 MKD elsewhere, with an editable 2–4-day estimate.

## Development and verification

```bash
npm run dev       # NestJS watch process; reads .env
npm run web       # Vite at http://127.0.0.1:5173
```

For the split setup, set `PUBLIC_ORIGIN=http://127.0.0.1:5173` and open that exact
origin. Vite proxies `/api` to port 8030. The normal built app needs one server.

```bash
npm run build
npm run format:check
npm test
npm run test:browser
```

Both test suites create and drop uniquely named disposable databases; they do
not reset the application's database. Use a dedicated PostgreSQL test instance
and a role with `CREATEDB`. Integration checks also need Python and matching
PostgreSQL client tools on `PATH` or in `PG_BIN`. Browser checks need Google
Chrome (`npx playwright install chrome`) and use a separate server on port 8042.
Integration checks use port 8041.

The verified suite contains **48 integration scenarios** and **19 Chrome
scenarios**, including mobile layout, concurrent checkout, transaction rollback,
code-only tracking, failed-attempt limits and backup/restore of photo bytes.
GitHub Actions runs build, formatting, integration and browser checks on pushes
and pull requests. Historical local evidence is in [docs/TESTING.md](docs/TESTING.md).
The live HTTPS checks are recorded in [docs/live-results.json](docs/live-results.json).

## Project structure

```text
api/src/          NestJS API, validation, domain services and PostgreSQL access
web/src/          React interface and application styles
web/public/       Local illustrations and shared LayerLocal visual assets
sql/              Numbered, idempotent database migrations
tests/            Real HTTP/PostgreSQL integration and Chrome scenarios
tools/            Import preparation, backup verification and PDF utilities
docs/             DFD mapping, data format, audit and test evidence
screenshots/      Browser captures using fictional test data
output/pdf/       Six-page Homework 3 document
.github/          CI, dependency-update configuration and contribution templates
```

React calls NestJS over same-origin HTTP. NestJS validates requests and uses
PostgreSQL transactions for orders, reservations, inventory, migration and
financial events. Product-photo bytes and hashed access codes are persisted in
PostgreSQL. See [architecture](docs/ARCHITECTURE.md) for the main boundaries.

## Documentation and homework

- [Deployment and operations](DEPLOYMENT.md)
- [Homework 1–2 requirements audit](docs/FINAL_SYSTEM_AUDIT.md)
- [DFD process coverage](docs/DFD_COVERAGE.md)
- [Data model, CSV/JSON import and preparation](docs/DATA_AND_IMPORT.md)
- [Testing and evidence](docs/TESTING.md)
- [Homework 3 PDF — six pages](output/pdf/DomDekor_Homework3.pdf)
- [Contributing](CONTRIBUTING.md) · [Security reporting](SECURITY.md)

Homework 3 uses a 12pt body, single spacing and 2cm margins. The original ten
Homework 1–2 pages and the combined sixteen-page PDF are kept private and are
excluded from this repository. `docs/homework3.html` is the source for the six
new pages. PDF authoring additionally needs PyMuPDF (`pip install pymupdf`):

```bash
node tools/print-homework.cjs
python tools/combine_pdf.py /path/to/original-homework-1-2.pdf
```

## Scope and attribution

This is a functional **educational demo** with fictional inputs. It does not
send real payments, courier requests, email or messages. Card payments,
international delivery, automatic courier APIs, AI recommendations and full
accounting are outside the original homework scope. The public demo uses a separate, freshly seeded database with fictional data;
see [DEPLOYMENT.md](DEPLOYMENT.md).

Visual assets were adapted from the author's LayerLocal project; that
application and its private data are not included. See
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The repository is available for
review with **all rights reserved**; no open-source license has been granted.
See [LICENSE](LICENSE).
