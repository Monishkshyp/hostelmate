# Project documentation

Read [SETUP](SETUP.md) first if you are joining the project, then [ARCHITECTURE](ARCHITECTURE.md) and
[CONTRIBUTING](../CONTRIBUTING.md). These documents serve different purposes; keep each up to date where it belongs.

| Document | Purpose |
| --- | --- |
| [Setup](SETUP.md) | Fresh machine, development commands, phone access and troubleshooting |
| [Architecture](ARCHITECTURE.md) | Frontend/backend/database responsibilities and important code paths |
| [Status](STATUS.md) | What is working, simulated, checked and still missing |
| [Roadmap](ROADMAP.md) | Ordered milestones and acceptance criteria for future work |
| [Decisions](DECISIONS.md) | Agreed product behaviour; change this when a decision changes |
| [Outpasses](OUTPASSES.md) | Personal-trip lifecycle, API and signed gate/retry rules |
| [Demo](DEMO.md) | Fictional accounts and the end-to-end demo walkthrough |
| [Data and recovery](DATA-AND-RECOVERY.md) | Storage, backups, restore boundaries and future database connection |
| [Contributing](../CONTRIBUTING.md) | Branch, issue, PR and review workflow |
| [Security progress](SECURITY-PROGRESS.md) | Ordered hardening, evidence and remaining gaps |
| [Security](../SECURITY.md) | Data/credential boundaries and reporting a problem |
| [Verification record](verification.json) | Machine-readable record of the most recent checks |
| [Demo handoff](DEMO-HANDOFF.md) | Showcase-day state, boundaries and ordered work (historical parts marked) |
| [Demo runbook](DEMO-RUNBOOK.md) | Checklist for rehearsing and running the live demo |
| [AWS staging plan](AWS-STAGING-PLAN.md) and [results](AWS-STAGING-RESULTS.md) | What was built on AWS, every release deployed, evidence and limits |
| [Complaints contract](COMPLAINTS-CONTRACT.md) | Complaint statuses, visibility and API |
| [Authorization](AUTHORIZATION.md) | Who can see and do what |
| [Security operations](SECURITY-OPERATIONS.md) and [abuse tests](SECURITY-ABUSE-TESTS.md) | Monitoring, recovery and the security test list |
| [Historical archive](archive/README.md) | Import provenance and retired scripts; not current setup instructions |

Source code determines actual implemented behaviour. If a document and the code disagree, report the
mismatch and update the relevant feature/test/document together; do not silently call a planned feature working.

- `PUSH.md` — phone notifications (Web Push).
