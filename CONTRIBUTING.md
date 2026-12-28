# Contributing

Open an issue describing the observed behavior or proposed change before a
large refactor. Keep the Macedonian interface, MKD amounts, domestic delivery,
cash-on-delivery flow and the documented Homework 1–2 requirements consistent.

1. Use Node 24, Python 3.10+ and an isolated PostgreSQL instance.
2. Follow [README.md](README.md) to install dependencies and configure `.env`.
3. Create a focused branch and implement the change with appropriate checks.
4. Run `npm run build`, `npm run format:check`, `npm test` and, for UI changes,
   `npm run test:browser`. Tests require a role with `CREATEDB` on a disposable
   local PostgreSQL instance, plus `pg_dump`/`pg_restore` on `PATH` or `PG_BIN`.
5. Describe the behavior, validation and limitations in the pull request.

Never commit `.env`, database exports, real customer information, passwords,
tracking codes from actual orders or screenshots containing private data.
Schema changes belong in a new numbered, idempotent SQL file under `sql/`.
Do not rewrite historical order snapshots or financial events.

Public visibility does not grant an open-source license; see [LICENSE](LICENSE).
