# Verification of React / NestJS / PostgreSQL

The final application was tested locally on 2026-12-28 with Node 24, TypeScript, installed Chrome via Playwright and PostgreSQL 18. The database is real PostgreSQL, not SQLite or an in-memory substitute. No real payments, courier operations or messages occurred.

## Build

`npm run build` type-checks both NestJS and React, compiles the API and builds React with Vite. The lockfile fixes installed versions. Source and tests are formatted with pinned Prettier. The runtime serves the built app and API on one origin.

## Integration: 48 scenarios

`npm test` starts a real NestJS HTTP server and creates a new uniquely named PostgreSQL test database. It drops **only that disposable database** afterward. Node's summary counts 49 passing tests because it includes the parent test plus 48 scenarios. Evidence: `integration-results.json`.

- DFD 1.1–1.3: catalog, variants, product edits/deactivation, physical receipt, corrections, damaged/repaired stock, constraints and historical price preservation.
- DFD 2.1–2.2: registration, profile/address updates, duplicate email rejection, owner/foreign access.
- DFD 3.1–3.2: isolated persistent carts, empty/invalid/unavailable quantity errors, guest/account checkout, atomic reservations and COD/shipment records, repeat-key identity, stale price and address errors, cancellation and rollback.
- Two simultaneous checkouts for the last unit: exactly one order/reservation succeeds.
- DFD 4.1–4.2: unpaid obligation, report separate from receipt, partial receipt, overpayment/refund rejection, proof history and duplicate-proof rollback.
- DFD 5.1–5.2: handover/physical issue/reservation closure, legal transitions, failed attempt/retry, delivered status independent of finance, token protection, good/damaged return inspection, complete/partial return due, closing checks.
- DFD 6.1–6.2: rule maintenance/priority/active state, exclude unavailable/in-cart variants, no automatic addition and decision events.
- DFD 7.1–7.2: invalid imports, CSV, product/customer/open/historical orders, preserved original price/date, stock/reservation/payment reconciliation, explicit approval, dedup/stable keys, pre-import snapshot and full rollback on approval failure.
- DFD 8.1–8.2: admin/customer roles, CSRF/origin protection, account deactivation/session revocation, self-demotion guard, settings/audit, all seven reports, CSV, incident counts and unverified-baseline suppression.

## Chrome: 19 scenarios

`npm run test:browser` creates an isolated PostgreSQL database and NestJS server on port 8042, exercises the real built React interface, then drops that database. The running preview and user carts are untouched. Evidence: `browser-results.json` and the PNGs in `screenshots/`.

1. Catalog search and server-persisted cart.
2. Accept complementary recommendation → guest COD → confirmation/token.
3. Reload tracking; deny access without token.
4. Admin handover and actual saved shipment events through DELIVERED.
5. Reported COD remains separate from received funds; proof-based reconciliation.
6. Buyer requests return; admin receives good/damaged items and records refund.
7. Admin product creation and stock receipt.
8. Recommendation-rule editing.
9. Checked import approval, rows and protected backup download.
10. All seven reports and CSV download.
11. 390px cart without horizontal overflow, skip recommendation, Bitola tariff and guest cancellation.
12. Registration, login and profile editing.
13. Manual number/token lookup from another browser context.

No uncaught browser JavaScript errors were observed. Screenshots capture fictional orders at specific stages; the same order may later have a different saved state after the remainder of the test. Delivery events in screenshots are entered test data, not actual transport. The required cart/recommendation/payment/delivery images have been replaced with captures from the React app.

## Persistence / backup

`node --env-file=.env tools/verify-backup.cjs` runs native `pg_dump -Fc`, restores only into a newly created disposable database and compares all relevant table counts, order totals and physical/reserved/damaged stock. It leaves a private dump under ignored `data/`; sanitized evidence is `backup-results.json`. It needs PostgreSQL tools and a test role allowed to create a validation database. `PG_BIN` can select the installed tool directory.

The final Node application was restarted against the same PostgreSQL database. Order/account counts and physical/reserved/damaged stock matched before and after; `persistence-results.json` records the check. The final preview remains running on port 8030.

## Limits

Docker Engine was unavailable, so no container build or external hosting was tested. No broad device, accessibility, penetration or internet-capacity certification was performed. Tests use fictional inputs and validate application bookkeeping, not actual fulfillment, cash collection/refunds or source Instagram data quality. No public live/GitHub URL was created or submitted. See `DFD_COVERAGE.md` for the exact process-to-code mapping.

## Final Homework 1–2 audit additions

See `FINAL_SYSTEM_AUDIT.md` for the complete requirement matrix. Additional automated scenarios cover in-cart recommendations, real photo decoding/storage/import (including metadata stripping and non-image rejection), all open shipment import states, shared source-customer keys, verified history linking, SKU/description preservation, aggregate stock errors at preview, password change, verified/expiring/one-use recovery, offline admin recovery, expired-session guest continuation, UTC and schema constraints, six-month goals/month-end dates, transport retries/ETA-only changes, locality CSV, and privacy of internal proofs. Historical snapshots with unknown event dates are excluded from invented delivery-duration statistics.

Two controlled PostgreSQL triggers deliberately fail checkout and import after earlier writes. Both tests prove rollback of already inserted records/reservations and preservation of the cart; the triggers exist only in the disposable database and are dropped immediately. Browser scenarios 14–19 verify photo upload, goals dashboard, password change, recovery, expired-session guest continuation and migrated-history linking through the actual React forms. All 19 browser scenarios report no uncaught JS errors.

The final running preview is loopback-only. A before/after checksum comparison verified that existing order rows, items, inventory, carts and account rows survived the audited upgrade unchanged. Schema migration 3 adds explicit historical event-time provenance. The database remains separate from LayerLocal; tests never seed or reset it.


Tracking update: checkout fixtures now use six-character codes; checks include lowercase code-only lookup and invalid-code rejection. Repeated failed tracking attempts are verified to return 429 with Retry-After. Browser lookup uses only the code in a separate browser session. Existing order identifiers and long-code hashes are retained.

## Public Render verification

The deployed app at https://domdekor.onrender.com passed five grouped HTTPS
checks, including accept/skip recommendation paths, guest COD checkout,
idempotent resubmission, code-only tracking, authorization/origin checks and
cancellation that releases stock. The smoke script uses fictional records in
the separate hosted database and cancels its orders afterward. The sanitized
results are in `live-results.json`; no order access code or password is stored
in that report. The public storefront was also opened successfully in Chrome.
