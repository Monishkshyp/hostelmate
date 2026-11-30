# Hostel Mate project guidance

- This folder is the canonical local app. `docs/STATUS.md` distinguishes working functionality from remaining work.
- Design: Noir V1.1 (see docs/DECISIONS.md, 2026-11-29) replaces the earlier dark/list direction on branch `ui-playground`. Older references live in `design/previews/`.
  Do not force a viewport taller than the drawable screen.
- Keep real college contacts, secrets, runtime databases, pairing keys and biometric data outside Git/source archives.
  Checked-in demo identities use example.com only.
- Run `node scripts/project.mjs test` for behavioural changes and `node scripts/project.mjs build` for source changes.
  `node scripts/http-smoke.mjs` verifies real HTTP/SSE and restart behaviour using disposable data on port 3111.
- Only one process may own a local PGlite directory. Stop the local server before seeding or backing up.
- Missing verification must never be described as proof of absence. An evening return must not invent a morning
  departure. Browser-only UI checks do not establish physical-device compatibility or production security.
- Keep external hosting, real email/push, official roster sync and hardware status explicit. Do not publish or
  provision a new service merely to perform local development.

## Collaboration

- Read CONTRIBUTING.md for the branch/PR workflow and docs/ARCHITECTURE.md for code ownership boundaries.
- Frontend tests live in apps/web/test; API/persistence tests live in apps/api/test. The root runner executes both.
- Run npm run check:repo before committing. CI runs the repository check, test suite, build and HTTP smoke test.
- New contributors should be able to follow docs/SETUP.md without this chat or the original local source.
- Update STATUS when a feature becomes working, DECISIONS when agreed behaviour changes, and ROADMAP/Issues for ownership.
