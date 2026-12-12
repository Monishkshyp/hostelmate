# Roadmap and collaboration backlog

The target is a convincing working demo before **16 December 2026**. Keep the accepted mobile layout and
finger-swipe behaviour as the baseline. [STATUS](STATUS.md) records working functionality; this file defines
future scope. Use [repository Issues](https://github.com/Monishkshyp/hostelmate/issues) for ownership and PR links,
with one person leading each issue. Consult Issues for current assignments:

Status at 30 November 2026:

| Issue | Work | State |
| --- | --- | --- |
| [#1](https://github.com/Monishkshyp/hostelmate/issues/1) | Outpass departure and return | Done and deployed to staging |
| [#2](https://github.com/Monishkshyp/hostelmate/issues/2) | Complaints and guard service contacts | Done and deployed to staging |
| [#3](https://github.com/Monishkshyp/hostelmate/issues/3) | Real notifications and durable mess sending | Mess queue and corrections done; real email delivery limited by SES sandbox; phone push (Web Push) live on staging, verified on iPhone; Android check pending |
| [#4](https://github.com/Monishkshyp/hostelmate/issues/4) | Roster updates, transfers and graduation | Not started |
| [#5](https://github.com/Monishkshyp/hostelmate/issues/5) | Hosted deployment, recovery and validation | Free-plan staging live; recovery drills and production validation pending |
| [#6](https://github.com/Monishkshyp/hostelmate/issues/6) | Gate hardware and offline identification | Not started (demo PIN in use) |

## Outpass demo: implemented

Outpasses are implemented, merged and deployed. [API and lifecycle](OUTPASSES.md). The acceptance list below is
kept as the record of what was built; the gate also offers "Outpass going out" and "Outpass coming in", each
usable once per IST day.

Done when:

- A student creates an outpass with destination, purpose and planned departure/return times.
- The gate's demo PIN verifies identity against the matching outpass and records actual departure.
- No new outpass departure is permitted after 7:30 PM.
- Return records actual time; returns after 9 PM are flagged for guard follow-up without blocking entry.
- Active outpasses are shown separately and exempted from ordinary evening follow-up while applicable.
- The guard's recent activity uses "Outpass check-in" for those returns, not routine college returns.
- Duplicate requests cannot create duplicate passes/movements, and roles/hostel scope are tested.
- Formal paper-approved leave remains a separate workflow.

## Complaints and guard contacts (implemented)

Done when a student can report an issue using their assigned room, the hostel guard receives the complaint,
can update its status and use the appropriate service contact, and the student can track resolution/reopening.
Use dummy contacts until the approved college list is supplied. No parcel-photo workflow is needed. Next after the demo: admin-side complaint overview and real contact lists.

## Complete notification delivery

Add real email first, then OS push and resumable queued mess announcements/corrections. Google sign-in can
follow the existing email/password path. Read state, snooze and deadlines must retain their current meaning;
provider retries must not duplicate notifications or extend verification deadlines.

## College roster and lifecycle

Build an approved adapter/import path for roster updates, preview/validate changes, and handle hostel/room
transfers and graduation without recreating accounts or losing history. Use fictional source fixtures until
college access is provided. Update mess recipients from effective assignments, not academic-year guesses.

## Deployment and hardware

Verify hosted PostgreSQL, restore procedures, HTTPS and the chosen AWS setup before official records are used.
Validate an external fingerprint/card reader before replacing the demo PIN. Full offline identification,
biometric provisioning/deletion, power-loss backup and hardware health need their own validated design.
Complete security/load testing before claiming readiness for 1,000–2,000 daily users.

## How two people can split a feature

1. Write the acceptance criteria and agree one lead in the Issue.
2. Agree request/response fields and migration ownership before parallel frontend/backend changes.
3. Keep smaller PRs reviewable: schema/API with tests, then wired UI/gate behaviour, then device verification.
4. Review one another's code. Merge after the relevant checks pass and update STATUS/Issues.

This is a suggested workflow, not an assignment of your friend's responsibilities. Choose the split together.

## Security series release gates

Stages 1–6 are merged into `chore/staging-readiness` but the stacked PRs (#8–#16, #18) remain open against their parents and `main` has not received them. SECURITY-ABUSE-TESTS.md and SECURITY-OPERATIONS.md track the remaining independent review, merge integration, hosted HTTPS/proxy/CA/role validation, SES receipt/bounces, off-device restore and external alerts. No production readiness or 2,000-user capacity is claimed.
