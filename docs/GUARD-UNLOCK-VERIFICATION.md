# Guard unlock browser check — 29 November 2026

The reviewed UI from commit `4252de7` was built and exercised in the ChatGPT in-app browser on macOS.
The source behavior was unchanged; this branch pins the already-tested Node runtime and records evidence.
The browser displayed the existing narrow phone layout. This was not a physical iPhone/Android test.

The API used a disposable in-memory PGlite database on loopback port 3113, fictional example.com
accounts, a kiosk-wide lock, an identifier lock for room 102, and a daily failure ceiling. No running demo,
cloud database, real student account or real gate pairing key was used.

| Browser action | Observed result |
| --- | --- |
| Sign in as the fictional Anna guard and open Services → Unlock gate before starting duty | Gate selector, optional room/roll field and submit button disabled; Start duty instruction visible |
| Return Home and select Start duty | Home shows this phone on duty |
| Open Services → Unlock gate and submit room 102 | Success banner: Gate and selected room/roll limits cleared; optional field cleared |
| Submit again with the optional field blank | Success banner: Gate-wide limits cleared |
| Stop only the disposable API, then submit another unlock | Failure banner: Failed to fetch; entered room remains; submit is available again and no success is claimed |

The tab was closed and the disposable server stopped after the check. No physical-device result or
cloud/proxy/email result is inferred from these observations. Server authorization, hostel isolation,
audit writes and daily counter behavior are covered separately by the API integration tests.

# Node reproducibility

`.nvmrc` and `.node-version` pin Node 24.22.3, the exact version used by the reviewed successful local and
CI runs. CI prints Node, npm and component versions before installing dependencies. Pinning does not
establish a fix or root cause for the intermittent V8 WebAssembly JIT allocator crash. Preserve any future
crash log, exact runtime version and run URL; investigate/report it if it recurs. No tests are disabled.
