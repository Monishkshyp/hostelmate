# Hostel Mate

The main application is here: React/Vite web app + Fastify/TypeScript API + a PostgreSQL schema.
The approved, standalone design previews are preserved in `design/previews/`. The application screens
now use the same dark direction and call the API; the previews remain design references.

Read `docs/STATUS.md` for implemented features and remaining work, `docs/DEMO.md` for the walkthrough,
and `docs/DATA-AND-RECOVERY.md` for storage and backup details.

## Local setup

Requires a current supported Node.js with npm (tested with Node 24). No PostgreSQL installation is needed for the local demo.

```sh
npm ci
npm run db:seed
npm run build
npm start
```

Open http://localhost:3000. `/gate` is a separately paired gate interface. Only fictional `example.com`
accounts are in the checked-in roster: 12 students, 2 shared security accounts, 2 mess accounts and 1 administrator.
Email is a local development mailbox. Nothing is sent to real email addresses.

If npm is unavailable but dependencies are installed, these commands use Node directly:

```sh
node scripts/project.mjs seed
node scripts/project.mjs test
node scripts/project.mjs build
node scripts/project.mjs start
```

For a detached local preview, `python3 scripts/local-server.py start` (loopback only), or add `--lan`
to test on another device on the same Wi-Fi. Stop it with `python3 scripts/local-server.py stop`.
The local database has a single-process ownership lock; stop the server before seeding or backing up.

## Project map

- `apps/web/src/pages/`: authentication, student, security, mess, admin and gate screens.
- `apps/web/src/components/`: shared navigation, rows, statuses, inbox and development mailbox.
- `apps/web/src/gateQueue.ts`: IndexedDB gate outbox. No raw PIN is stored in that outbox.
- `apps/api/src/app.ts`: authentication, scoped routes, enrolment, gate actions and live updates.
- `apps/api/src/daily.ts`: IST calendar/deadline calculations, follow-up lists and durable in-app reminders.
- `database/migrations/`: versioned, additive database changes.
- `database/seeds/`: fictional college roster fixture.
- `design/previews/`: preserved approved UI references.
- `docs/`: current decisions, setup, verification, remaining work and recovery.
- `infra/`: infrastructure notes; no cloud resources provisioned.
- `scripts/`: portable project commands, local server control, demo fixtures and backup helper.

Runtime data, pairing keys, secrets, dependencies and build output are excluded from Git. No official college
records or biometric templates are included. A configured `DATABASE_URL` selects hosted PostgreSQL later;
that connection and its backups still need deployment-specific verification.
