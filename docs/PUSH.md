# Phone notifications (Web Push)

Status: **live on staging (release c0a490a, 12 Dec 2026). Verified on a real iPhone (Home Screen app): test notification received, including after an update without closing the app. Android not yet tried.**

## What users see
- Students: a "Get alerts on this phone" card on Home (dismissible with "Not now") and in Profile.
- Guards and mess: the same control in Account.
- "Turn on" asks the phone for permission once. After that, "Send a test" and "Turn off" are available.
- iPhone: alerts work only after **Share → Add to Home Screen** and opening the app from there (iOS 16.4+). The card says so.
- The transport in-charge receives no notices yet, so has no control.

## What is pushed
Every in-app notice is also pushed to opted-in phones of the people who would see it in their inbox:
bus confirmed / delayed / cancelled / left / arrived / seat removed, morning and evening gate reminders,
departure not verified, outpass overdue, complaint updates, mess announcements, and guard summaries for their hostel.
Same audience rules as `GET /api/notifications`; a notice is pushed once (re-opening a resolved notice pushes again).

## How it works
- Standard Web Push (RFC 8291 encryption, VAPID signing) via the `web-push` library. No Firebase or other account.
- VAPID keys are **derived from APP_SECRET** (`push.ts → vapidKeys`), so deployment needs no new secret and keys survive restarts.
  Rotating APP_SECRET changes the key; browsers then re-subscribe automatically next time the app opens.
- `createNotice` writes one `push_outbox` row per subscribed phone in the same transaction; a worker (every 2 s) sends them.
  Retries with back-off, gives up after 5 attempts; messages older than 6 hours are dropped. A 404/410 from the push service deletes the subscription.
- A subscription is tied to the **sign-in session** that created it. Sign out, "sign out all devices", session expiry or a guard-phone
  takeover stops pushes to that phone immediately (also checked again at send time). Signing out also unsubscribes the browser.
  On the next sign-in on a phone that already allowed notifications, the app re-links it automatically (so guards need not re-enable each shift).
- Since 23 Dec 2026 push uses the full HTTP sign-in rule, including the **idle limit** (2 h for guards and mess, 7 days for students):
  an idle-expired sign-in receives nothing until someone signs in again on that phone.
- Only real push-service hosts are accepted as endpoints (Google, Mozilla, Apple, Microsoft), so the server cannot be pointed at arbitrary URLs.
- Payload is short notice text only (never codes or PINs), encrypted end to end to the phone.

## Operations
- Migration `015_push.sql`; re-run `database/runtime-grants.sql` (adds `push_subscriptions`, `push_outbox`).
- The staging host already allows outbound HTTPS (443), which is all push needs. No AWS change, no new secret.
- VAPID subject is `PUBLIC_ORIGIN` (mailto fallback locally).

## Limits
Delivery is best effort: battery savers, Focus modes or blocked notifications can hide alerts. The in-app inbox remains the record.
Not tested: Android delivery, behaviour with many thousands of subscriptions.

## Lesson from the first iPhone test
The first test after deploying cd230ac did not appear although Apple accepted it: the phone was still running the previous
service worker (no push handler). PR #46 (c0a490a) makes new service-worker versions take over immediately (`skipWaiting` + `clients.claim`)
and bypasses the HTTP cache for `sw.js`; after that deploy the test arrived without closing the app.
