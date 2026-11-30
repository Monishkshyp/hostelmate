# Hostel Mate

> **About the demo data:** every name, email and password in this repository is fictional. Cloud resource IDs and the live staging address have been replaced with placeholders. Never use the public demo password anywhere real.

[Repository](https://github.com/Monishkshyp/hostelmate) · [Open work](https://github.com/Monishkshyp/hostelmate/issues) · [CI checks](https://github.com/Monishkshyp/hostelmate/actions)

A college-hostel web app for students, security, mess staff and administration. It replaces daily gate
register entries with a verified digital record and keeps hostel updates in one place.

**Current stage:** working local demo with fictional data. Daily verification, gate PIN setup, reminders and
snooze, mess announcements, parcel notices and demo outpasses are implemented. Complaints, official college
sync, real email/push, hardware and cloud deployment are still pending. See [current status](docs/STATUS.md).

## Start here

| You want to… | Open |
| --- | --- |
| Run the app on your computer | [Setup guide](docs/SETUP.md) |
| Make your first contribution | [Contributing](CONTRIBUTING.md) |
| Understand frontend, API and database boundaries | [Architecture](docs/ARCHITECTURE.md) |
| Pick the next piece of work | [Roadmap](docs/ROADMAP.md) and repository Issues |
| Try the complete demo | [Demo walkthrough](docs/DEMO.md) |
| Find all project documentation | [Documentation index](docs/README.md) |

## Quick start

Install **Node.js 24** with npm and Git. The local demo needs no AWS account, external database or email credentials.

```sh
npm ci
npm run db:seed
npm run db:demo-accounts
npm run build
npm start
```

Open **http://localhost:3000**. Sign in as `alex@example.com` with `Demo hostel mate 2026!`.
The optional `db:demo-accounts` command creates missing fictional accounts only; omit it to test signup and
email OTP through the on-screen development mailbox. [All demo roles and emails](docs/DEMO.md#accounts).

The API stores its local database and generated development secret in ignored `.local/`. Each collaborator
has their own data. Stop the server before seeding or backing up that directory.

## Repository layout

```text
hostelmate/
├── apps/
│   ├── web/                   React + Vite frontend
│   │   ├── src/pages/         Student, Security, Mess, Admin, Auth and Gate
│   │   ├── src/components/    Shared UI and swipe navigation
│   │   ├── public/            App icons, manifest and public-shell service worker
│   │   └── test/              Frontend gesture regression tests
│   └── api/                   Fastify + TypeScript backend
│       ├── src/               Auth, access checks, gate events and daily rules
│       └── test/              API, database and persistence tests
├── database/
│   ├── migrations/            Numbered, additive PostgreSQL migrations
│   └── seeds/                 Fictional example.com college roster
├── design/previews/           Approved design references; independent mock data
├── docs/                      Setup, architecture, decisions, roadmap and verification
├── scripts/                   Project commands, HTTP smoke test, server and backup helpers
├── .github/                   CI, issue forms, PR template and default code reviewer
├── infra/                     Hosting notes; no provisioned infrastructure yet
└── packages/shared/           Reserved for shared contracts; not a built package yet
```

## Development and checks

For hot reload, use two terminals: `npm run dev:api` and `npm run dev:web`. Open the frontend on
http://localhost:5173; it proxies API requests to port 3000. Use one API process per local database.

```sh
npm run check:repo   # Tracked-file hygiene and fictional-roster check
npm test            # Backend + frontend regression tests
npm run build       # TypeScript checks and web bundle
npm run test:http   # Disposable database, actual HTTP/SSE and graceful restart check
```

GitHub Actions runs these checks for pull requests and pushes to `main`. It does not deploy anything.
Desktop/browser checks do not replace physical iPhone/Android testing for gestures. The latest swipe fix
was confirmed by the project owner on an iPhone; preserve that behaviour when refining the UI.

## Working together

Use one short-lived branch per issue, agree on the API/data shape when a task spans frontend and backend,
then open a PR for review. Keep `main` as the working demo. [Detailed workflow](CONTRIBUTING.md).

Secrets, pairing keys, runtime databases, backups and real student/biometric records stay outside Git.
Read [security boundaries](SECURITY.md) and [data and recovery](docs/DATA-AND-RECOVERY.md) before integrating
college data or deploying. Private source control is not a database backup.
