# Security policy

This is an educational demo, not a production security certification. Only the
current `main` branch is maintained. Use fictional customer and financial data.

For a suspected vulnerability, use GitHub's **Security → Report a vulnerability**
when private reporting is available, or contact the repository owner privately
through their GitHub profile. Do not publish credentials, personal information
or working exploit details in a public issue.

Before deployment, configure HTTPS, exact `PUBLIC_ORIGIN`, `COOKIE_SECURE=true`,
a private PostgreSQL instance, separate strong database/admin credentials and
tested private backups. Remove the initial admin seed password after setup.
The six-character order code grants access to an order: keep it private. The
failed-attempt limiter is process-local; multiple instances need shared limits
and appropriate reverse-proxy configuration. Neither secrets nor customer
databases belong in GitHub Actions artifacts or repository files.

See [DEPLOYMENT.md](DEPLOYMENT.md) for configuration and operational boundaries.
