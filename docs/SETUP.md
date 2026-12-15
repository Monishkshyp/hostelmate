# Setup for a new collaborator

## Requirements

- Git.
- Node.js **24.7 or later within Node 24** with npm. The repository includes `.nvmrc` and `.node-version` for version managers.
  Both currently pin **24.22.3** for reproducible local/CI crash diagnostics; update the pin deliberately.
- macOS or Linux for the optional Python server/backup helpers. Python is not needed for the main Node workflow.

Use your own GitHub login and accept the owner's collaborator invitation before cloning the private repo.
Do not share the owner's GitHub token or a cloud account password.

OTP email is currently a private local demo mailbox. The SES adapter and encrypted queue are implemented;
real delivery is not configured/verified by local tests. Production returns 503 without a production mail
adapter; do not expose the demo mailbox to work around this.
OTP limits/retention and the remaining security steps are documented in [security progress](SECURITY-PROGRESS.md).

Administration now requires authenticator setup after initial email/password verification. In an
authenticator app, choose manual setup-key entry with time-based six-digit codes and a 30-second period.
Save the ten recovery codes privately when shown; they cannot be read back. Existing demo password-only
accounts must verify their email and password before first enrolment. This does not enable MFA on a real
external account or send real mail. See [authorization](AUTHORIZATION.md) for route scope and key rotation.
Migration 007 invalidates older unversioned gate grants; resolve unsynced demo records before upgrading.

## Fresh clone

```sh
git clone https://github.com/Monishkshyp/hostelmate.git
cd hostelmate
npm ci
export APP_ENV=development
export DEV_MAILBOX_ENABLED=true
npm run db:seed
npm run db:demo-accounts
npm run build
npm start
```

Open http://localhost:3000. An unset `APP_ENV` defaults to production; explicitly set it to `development`
for a local walkthrough. Development binds to `127.0.0.1` by default. The demo mailbox has a separate
opt-in flag and only answers loopback requests; never expose it through a LAN listener or public proxy.
The seed creates a local PGlite database, two hostels and 17 fictional approved
identities. `db:demo-accounts` creates missing accounts with the demo password; omit it to try signup/OTP.
Use `alex@example.com` / `Demo hostel mate 2026!` for the student screen. Other roles are in [DEMO](DEMO.md).

No `.env` or external service is required. The demo generates a local development secret and writes emails
to its development mailbox, not to Gmail. Each computer has its own database and kiosk keys.

To apply later schema changes, stop the API and run `npm run db:migrate`. Do not delete `.local` to resolve
an error without first deciding whether its demo history and pairing keys should be preserved.

## Hot reload

After seeding, use two terminals:

```sh
# Terminal 1
npm run dev:api
```

```sh
# Terminal 2
npm run dev:web
```

Open http://localhost:5173. Vite proxies `/api` to port 3000. `npm run dev:api` explicitly starts the local
development mode with the demo mailbox enabled. Run either the normal API server or the watch
server, not both against the same `.local` database. Stop the foreground server with Ctrl+C.

## Checks

| Command | What it verifies |
| --- | --- |
| `npm run check:repo` | Forbidden tracked files, common credential patterns, fictional roster |
| `npm run typecheck` | API, frontend and frontend-test TypeScript |
| `npm test` | API/persistence tests and frontend gesture regression tests |
| `npm run test:api` / `npm run test:web` | Focused backend or frontend suite |
| `npm run build` | TypeScript checks and the built web/PWA shell |
| `npm run test:http` | Actual HTTP, live updates and restart persistence with disposable data |

CI runs the repository check, tests, build and HTTP smoke test. These do not prove physical-device UI
behaviour; record iPhone/Android checks separately in the PR.

## Phone testing

Run the API on a host reachable from the phone and connect both devices to the same Wi-Fi. On macOS/Linux,
the optional detached helper is `python3 scripts/local-server.py start --lan`; stop it with the same command
using `stop`. For an ordinary foreground server, explicitly set `HOST=0.0.0.0` in development to accept
LAN connections; the default listener is loopback only. Use a seeded password account on the phone;
the development mailbox remains accessible only from the computer itself.

Open `http://YOUR_COMPUTER_WIFI_IP:3000` on the phone. `localhost` on the phone means the phone itself.
The address can change when Wi-Fi changes. The computer must stay awake. Plain LAN HTTP does not support
cold-launch service-worker caching; use localhost for local offline checks or HTTPS when deployed.

## Optional environment

The API reads process environment values. `.env.example` documents them, but merely copying it to `.env`
does not load it. Export values in your shell or use Node's explicit loader:

```sh
node --env-file=.env scripts/project.mjs start
```

Leave `DATABASE_URL` unset for PGlite. `DATABASE_URL` selects real PostgreSQL, which still needs a verified
hosting/access/backup setup before official use. Keep every real value outside Git. `NODE_ENV` does not opt
the app into development mode; use `APP_ENV=development` only on a private local machine.

Production must set `TRUSTED_PROXIES` to the exact reverse-proxy addresses or bounded CIDRs that connect to
the app (for example, the private ALB subnet CIDRs). Fastify trusts forwarded client-IP and HTTPS headers
only from those networks. Do not use `0.0.0.0/0` or trust client-supplied forwarding headers directly.
IPv4 ranges wider than /16 and IPv6 ranges wider than /48 are rejected. Explicitly set
`APP_ENV=production`, run one API instance on Node >=24.7, and apply migration 011 with the owner role
before starting the new app. See [security operations](SECURITY-OPERATIONS.md#deployment-requirements-and-known-limits).

## Troubleshooting

- **Wrong Node version / missing npm:** install Node 24 with npm; reopen the terminal and check `node --version` / `npm --version`.
- **Local database already in use:** stop the existing API before running seed/migrate or starting another API.
- **Port 3000 occupied:** stop the earlier demo process; do not start a second process on another port against the same data.
- **No Gmail message:** use the local demo mailbox. Real delivery is not configured.
- **No gate PIN yet:** finish the guard-issued setup flow in [DEMO](DEMO.md); gate pairing is separate from student login.
- **A test file fails with `# Fatal error in , line 0` / `Check failed: jit_page.has_value()`:** a Node 24 V8 WebAssembly bug.
  Run tests through `npm test` / `node scripts/project.mjs test`, which pass `--no-wasm-code-gc`; see [DECISIONS](DECISIONS.md).
- **HTTP smoke test fails to listen:** ensure loopback port 3111 is free and local networking is allowed.
- **A change is missing on the phone:** reload the page/app before testing; retain the accepted font and viewport settings.
