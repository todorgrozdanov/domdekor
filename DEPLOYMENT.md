# Deployment and operations

The deployable artifact is the **DomDekor React/NestJS/PostgreSQL app in this folder**. Never publish the parent LayerLocal project, runtime databases, `.env`, local demo credentials or the ignored archive.

## Source repository

The public source repository is [todorgrozdanov/domdekor](https://github.com/todorgrozdanov/domdekor).
Only the standalone DomDekor application is versioned. Runtime databases, local
credentials, the retired prototype and the original Homework 1–2 PDF are excluded.
A GitHub source URL is separate from a deployed application URL. No public web
hosting has been configured yet.

## Container option

Use a host capable of a Node container, PostgreSQL and HTTPS routing. The Dockerfile builds React and compiles NestJS; the runtime uses the built output and production dependencies. `compose.yaml` provides PostgreSQL 18 with a persistent volume and the application on loopback 8030.

1. Copy `.env.example` to `.env`. Set a URL-safe random `POSTGRES_PASSWORD`, a separate 12+ character `DEMO_ADMIN_PASSWORD`, the desired fictional admin email and `PUBLIC_ORIGIN=http://localhost:8030` for local testing.
2. Run `docker compose up --build`. Visit http://localhost:8030. Database is not published to a host port.
3. On an actual server, put an HTTPS reverse proxy in front of app port 8030. Set `PUBLIC_ORIGIN` to the exact actual HTTPS origin (no trailing slash) and `COOKIE_SECURE=true`. Keep the database private and persistent.
4. Provision the initial admin using the environment once; after confirming login remove the password seed from the running environment. It is only used for INSERT-if-absent, never to reset existing accounts. Use fictional demonstration data.

Docker Engine was unavailable in this session, so this container configuration was not built/run here. The same source/build was verified natively with Node 24 and PostgreSQL 18. For a provider without Docker, run `npm ci`, `npm run build`, then `npm start` with `DATABASE_URL`, host-assigned `PORT`, `HOST=0.0.0.0`, exact `PUBLIC_ORIGIN` and HTTPS cookie setting. A static-only host cannot run NestJS/PostgreSQL.

## Database and operation

Create an isolated database owned by the app role, not an existing marketplace database. Startup applies `sql/001-schema.sql` idempotently and records schema migrations 1–4. PostgreSQL data is the authoritative state; restarting the Node app does not reseed existing products or lose orders. In Compose the volume is persistent; do not run volume-deleting commands unless intentionally discarding a disposable demo.


For backup use `pg_dump -Fc` against the DomDekor database, store the dump privately, restore into a **new validation database** with `pg_restore`, and compare counts/order amounts/reserved stock. Before migration keep the export, verified backup and explicit owner approval. Import transaction failures roll back automatically. The downloadable pre-import JSON is a business-data audit snapshot; it does not replace a complete tested database backup. After successful import, rollback must consider subsequent activity and use a separately verified recovery environment.

This remains a fictional teaching application. A real commerce launch requires external operating procedures and further capacity/security/retention validation. No payment gateway, courier API or automatic email integration is connected.

## Verify the actual published URL before submission

- Catalog → cart → accept and skip recommendation → guest checkout → token tracking.
- Register/login, profile/address, account cart and own history; foreign history must be denied.
- Admin product/variant/stock/rule maintenance, order handover, legal delivery transitions, cancellation/return inspection, reported/received/refunded COD and proof history.
- Import preview/errors/approval, stable-key deduplication, protected backup download, seven reports and CSV.
- Restart the Node app; verify previously saved orders and stock remain.

Use fictional data only. Once you independently publish, insert the **real live URL** and **real GitHub URL** on page 6 of `docs/homework3.html`, add required student identity and regenerate:

```text
node tools/print-homework.cjs
python tools/combine_pdf.py "ABSOLUTE_PATH_TO_ORIGINAL_HOMEWORK_1_2.pdf"
```

The six-page and combined PDFs explicitly say the public links are not yet published. The localhost link is only a local preview and does not satisfy the instructor's remote-access requirement. No deployment, push or submission was performed here.

## Account recovery and photos

Product photos are stored in PostgreSQL, so the existing persistent database volume/dump preserves them without a separate writable image folder. Restore verification includes media and recovery tables. No external image URLs are fetched.

Users can change their password with the old password. Forgotten passwords use an admin identity-check workflow and a hashed one-use 30-minute token, handed directly to the verified owner; no email delivery is claimed. For a sole admin locked out of the UI, a trusted operator with DB access can set `NEW_ADMIN_PASSWORD` privately and run `node --env-file=.env tools/admin-password.cjs ADMIN_EMAIL`. The tool updates only an active ADMIN, revokes sessions and records an audit event. It is also included in the app container. Never put that secret in a URL or source repository.

The optional Python migration cleaner runs on the owner's workstation before JSON/CSV staging; the Node container has no Python runtime requirement. Native tests additionally need Python 3.10+ to verify the cleaner.

Tracking update: migration 004 adds a unique hashed-code index. New codes contain six letters/digits; existing codes remain valid without changing old orders. POST /api/tracking resolves a code without an order number. The local in-memory failed-attempt limiter must use shared storage when running multiple API instances.
