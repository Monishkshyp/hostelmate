# Contributing to Hostel Mate

## First contribution

1. Follow [SETUP](docs/SETUP.md) and run the demo locally.
2. Read [STATUS](docs/STATUS.md) and [DECISIONS](docs/DECISIONS.md), then choose an Issue from the roadmap.
3. Agree who owns that issue before coding. If both of you touch the same route, migration or UI component,
   agree the file/API boundary first.
4. Create a branch from current `main`:

```sh
git switch main
git pull --ff-only
git switch -c feat/outpass-flow
```

Use `feat/<short-name>`, `fix/<short-name>` or `docs/<short-name>`. One branch should have one reviewable purpose.

## Where to change things

| Change | Location |
| --- | --- |
| Student/security/mess/admin UI | `apps/web/src/pages/` |
| Shared navigation, rows and inbox | `apps/web/src/components/` |
| Gate outbox | `apps/web/src/gateQueue.ts` |
| API routes, authentication and hostel scope | `apps/api/src/app.ts` |
| IST daily rules and reminders | `apps/api/src/daily.ts` |
| SQL schema | A new file in `database/migrations/` |
| Demo roster | `database/seeds/demo-roster.json` — fictional identities only |
| API/persistence tests | `apps/api/test/` |
| Frontend gesture tests | `apps/web/test/` |
| Product requirements and completed work | `docs/DECISIONS.md`, `docs/STATUS.md`, `docs/ROADMAP.md` |

The API route file is currently shared across features. Avoid unrelated edits or whole-file formatting in
feature PRs; extract a module when that extraction has its own clear scope. Do not create a second database
folder, duplicate the frontend or add a new framework without agreeing on it first.

## Before opening a PR

Run the checks relevant to your change and include the actual results:

```sh
npm run check:repo
npm test
npm run build
npm run test:http
```

`test:http` uses a disposable database and loopback port 3111. It must not use the running demo's `.local`.
For a focused loop, `npm run test:api`, `npm run test:web` and `npm run typecheck` are also available.
Documentation-only changes need the repository check and a review of links/commands; do not claim other
checks were run if they were not.

For visual or gesture changes, test the relevant screen on an actual device when available. Record the
browser, device and test performed. Mouse drag success does not establish touch success; the child-capture
regression in `apps/web/test/gesture.test.ts` exists because the distinction caused a real bug.
If a device is unavailable, state that clearly so the reviewer can perform that check.

## Database and API changes

- Add a new numbered migration. Do not edit an applied migration to change a collaborator's schema.
- Keep the permanent student UUID and dated assignments; do not erase history on hostel changes.
- Enforce roles, hostel scope and business rules on the server. Browser checks are only presentation.
- New writes need clear retry/idempotency behaviour if reconnecting can repeat a request.
- Explain new environment values and migrations in the PR.
- Use fictional records and local test data; do not copy live college data into fixtures or PR screenshots.

## Review and merge

```sh
git add <files-you-changed>
git commit -m "Add outpass departure validation"
git push -u origin feat/outpass-flow
```

Open a PR into `main`, link its Issue and describe the resulting behaviour and validation. The default
CODEOWNERS reviewer is Monish until you agree on further ownership. Review each other's work and use a
squash merge for a small feature branch. Resolve conflicts on the feature branch and rerun affected checks.

Do not force-push or directly edit `main` as the normal team workflow. GitHub branch-protection enforcement
is a separate repository setting and depends on the account/plan; these files alone do not enforce it.
[GitHub's branch-protection documentation](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).

After merging, update `main` and start the next task on a new branch. Update `STATUS` when a feature becomes
real, `DECISIONS` when agreed behaviour changes, and the Issue/roadmap when acceptance criteria are complete.
