# CogniClash — Complete Product Guide (how the app works)

> **What this document is:** a single, accurate walkthrough of the CogniClash platform as it exists in this repository — what it does, who uses it, what each role can do, and how every main flow works end to end. It is derived from the current code (routes, controllers, models, pages), not from older notes.
>
> **Naming note:** the product is branded **CogniClash** (previously "CodeClash"). The internal desktop scheme and some package identifiers still use `codeclash` (e.g. `codeclash://app`, `window.codeClashDesktop`). Both desktop origins (`codeclash://app` and `cogniclash://app`) are accepted.

---

## 1. What CogniClash is

CogniClash is a **secure coding assessment + adaptive learning platform** used by institutions, colleges, bootcamps and hiring teams. It has three core experiences on one shared account:

1. **Battle Rooms** — private, timed contests created by an organisation/organiser. Participants join with a room key.
2. **Daily Global Challenge** — one server-scheduled public challenge per day with individual and organisation rankings.
3. **Thrive (Learning Center)** — AI-tutored, purchase-gated adaptive courses. Every student must master the same approved objectives; the AI adapts the teaching, never the outcome.

Around those sit **certificates**, **admin/creator back-office screens**, **integrity monitoring**, and **reports**.

Every submission is judged **server-side** on an isolated Java execution engine. The client is never trusted for scores, rankings, mastery or "passed" status.

---

## 2. The two clients (web + desktop)

There is one React app (`frontend/`) and one Electron shell (`desktop/`) that wrap the **same** app; both talk to the same REST API (`backend/`).

| Client | What it is | Why it exists |
|---|---|---|
| **Web app** (browser) | React SPA served from `frontend/` | Public landing, marketing, registration, and everyday use |
| **Desktop app** (Windows, Electron) | Wraps the same React app, adds native capabilities | Locked-down assessment environment, local Java execution, offline-capable judging, native window controls, on-device speech |

The desktop app adds these capabilities that the browser does not have:

- **Challenge mode** — native kiosk/fullscreen lock while a test is running (`window.codeClashDesktop.window.setChallengeMode`).
- **Local Java execution** — a bundled Java engine runs student code **on the participant's machine** instead of the server (see §4.4), then sends the results to the server to be verified and scored.
- **Window/app hardening** — custom title bar, single-instance lock, no DevTools in packaged builds, secure token storage, and a trusted-sender check on every native call.
- **Speech-to-text / voice** — a persistent local speech worker for the AI tutor in Thrive.

**Desktop-only screens:** the **strict assessment** flow (`/strict-assessment/:moduleId`) is only available inside the desktop app; opening it in a browser shows an "install desktop" gate.

---

## 3. Roles — who they are and what they can do

CogniClash has exactly **three** effective roles. The backend derives the role from the user record (`getAssessmentRole`), and the UI mirrors the same mapping (`frontend/src/routes/roleAccess.js`).

| Role | How you get it | What it means |
|---|---|---|
| **CANDIDATE** (Participant) | Default for every `USER` account | Takes challenges, joins battle rooms, learns in Thrive, earns certificates |
| **ORGANIZATION_USER** (Organisation account / "primary admin" / creator) | A `USER` with `creatorType: "ORGANIZATION"` (or `assessmentRole: "ORGANIZATION_USER"`) | **Creates and runs battle rooms**, manages their organisation profile, sees their organisation's rankings and certificates |
| **SUPER_ADMIN** (AMUX admin) | `role: "ADMIN"` | Runs the **Daily Global Challenge**, manages organisations & candidates, authors **Thrive** courses, monitors everything |

> A user can never promote themselves. The role is derived from server-side account fields, and admin-only API routes are protected by `requireAssessmentRole("SUPER_ADMIN")` on the backend — the frontend hide/show is only cosmetic. A crafted request from a candidate cannot reach an admin route.

### 3.1 CANDIDATE (Participant) — capabilities

- Register / verify email (OTP) / sign in / reset password / manage sessions and profile.
- **Challenges** page: see today's Daily Global Challenge, and every published/assigned challenge.
- Take the **Daily Global Challenge** (one attempt per day) and view rankings/history/certificates.
- Take **strict assessments** (desktop only) assigned to their organisation.
- **Battle Rooms**: join with a room key (optional team name), run code against visible cases, submit, end the test, view the leaderboard and their own result, download their certificate.
- **Thrive (Learning Center)**: browse programs, purchase modules, learn with the AI tutor, complete tasks, earn module certificates.

### 3.2 ORGANIZATION_USER (Organisation account / creator) — capabilities

Everything a candidate can do, **plus**:

- **Create battle rooms**: author questions (signature, starter code, visible + hidden tests, reference solution), schedule, set limits, choose access mode, moderation rule, leaderboard visibility, reuse policy.
- **Start** an unscheduled room, **share the room key**, **close** the room, **reuse** (clone) a room.
- **Monitor participants**: who solved what, scores, team, status (search / filter / CSV export).
- **Leaderboard / results / reports**: view the creator view of the leaderboard, download PDF/Excel reports and per-participant PDFs, retry failed result emails.
- **Organisation profile** and their organisation's **history / rankings / certificates**.
- Their own **Thrive** learning as a student.

### 3.3 SUPER_ADMIN (AMUX admin) — capabilities

- **Daily Global Challenge**: author and **publish** the global challenge question; manage the daily cycles; manage the frozen roster; **finalize** a cycle (lock rankings + issue certificates); **disqualify** candidates.
- **Organisations & candidates**: create organisations, assign/remove candidates from organisations, activate/deactivate candidates and organisations.
- **Thrive authoring**: create programs → modules → topics with objectives, mastery criteria, prerequisites and tasks; publish/unpublish (versioned); AI-drafted topic proposals (needs review); tutor/task preview.
- **Monitors** the platform (AI usage, completions, purchases/entitlements) and can also view battle-room participants (super-admin access is allowed by the API).
- Can still act as a student/creator on their own account.

---

## 4. The core flows (end to end)

### 4.1 Accounts: register → verify → sign in

1. **Register** (email + name + password). A 6-digit **OTP** is emailed (via Resend).
2. **Verify OTP** → the account becomes verified and usable.
3. **Sign in** with email + password (the primary flow), which issues:
   - a **short-lived access token** (JWT) and a **refresh token**;
   - tokens rotate on refresh; sign-out (or *logout all devices*) revokes the session.
4. **Sessions** are stored server-side; the Profile screen lets a user review/revoke them.
5. Password **reset** is also email-driven.
6. Signing in with an email/password that also has an **organisation** account also unlocks the organisation role features (Battle Room creation, organisation profile).

Mitigations (anti-abuse): login/OTP/reset endpoints are rate-limited **per account + network** (so an institution behind one shared IP is not treated as a single attacker). Brute force against one email is still throttled.

### 4.2 Battle Rooms — create → join → battle → results

#### A. Creating a room (creator: ORGANIZATION_USER / SUPER_ADMIN)

1. Open **Create Battle Room** → author **one or more questions** with the authoring wizard:
   - title, statement, constraints, difficulty, category, tags, hints, examples;
   - a **structured Java function signature** (name, return type, typed parameters) — the wizard can generate the signature and starter code;
   - **test cases** defined per parameter, each optionally marked **hidden**;
   - a **reference solution** (Java) — used only at authoring time to generate expected outputs; it is never shown to participants and never used at grading time.
2. Choose the room rules: schedule (fixed start/end **or** manual start), time limit, max participants, candidate access (`OPEN` or `ALLOWLIST` of emails), moderation action (`FLAG` or `DISQUALIFY`), leaderboard visibility, reuse allowed.
3. Save → the room is created in `UPCOMING` status with a unique **6-character room key**; the creator shares that key.

#### B. Joining (participant: any authenticated user, desktop/PC only)

1. Enter the **room key** on the Battle Room page (also optionally a **team name** — optional, shown on the leaderboard when present).
2. The server checks:
   - the room exists and is live;
   - the **schedule window is open** (the server-computed window is authoritative, not a status flag the client sends);
   - the email is allowlisted when the room is `ALLOWLIST`;
   - the room is not full.
3. On first join the server atomically reserves a seat and creates a `BattleRoomSubmission` (one `PENDING` result per question) and snapshots the participant's name/organisation.
4. A participant who completed or was disqualified cannot re-enter; rejoining while the room is live resumes the same submission.
- Mobile devices are blocked from joining/taking the battle (tests are desktop/PC only).

#### C. Battling (solving the question)

- A **fullscreen gate** (`ProctorGuard`) must be passed before coding: click **Enter Fullscreen**. In the web browser it uses the browser Fullscreen API; in the desktop app it uses native kiosk mode. If the browser cannot do fullscreen, the participant is told and allowed to continue (the session is still monitored).
- **Run** → executes the code against **visible** test cases only, creates no submission, returns pass/fail per visible case. Hidden cases are never included.
- **Submit** → validates the request (room code, question id, Java-only, code ≤ 50,000 chars, replay-protecting nonce), rejects any client-supplied execution result, records the code and marks the question `PENDING_VERIFICATION`.
- **End Test** → finalises the participant's submission as `COMPLETED`.
- **Integrity** — `ProctorGuard` records fullscreen exits, tab switches, window blur, copy/paste attempts, DevTools shortcuts, etc. These become a weighted **risk score** (LOW / MEDIUM / HIGH). Based on the room's moderation action, suspicious activity is either flagged or **disqualifies** the participant (score zeroed).

#### D. Verification & scoring

1. A background **verification worker** claims a `PENDING_VERIFICATION` result (with a lease so two workers don't double-run it).
2. It executes the submitted code against **all** test cases (visible **and hidden**). Hidden inputs/expected outputs never leave the server and never appear in the API response or the participant UI.
3. Per-question score = `points × passedTestCases / totalTestCases`.
4. A submission's total = sum across its questions.
5. A participant is **ranked** only when their submission is finalised and not disqualified.

#### E. Leaderboard, results & closure

- **Leaderboard**: ranked by total score → solve time → execution efficiency.
  - Participants see name, organisation, **team name (if any)**, score, solved count.
  - The creator sees extra fields (emails, moderation flags, disqualification controls).
- **Auto-close**: when the room's window ends, a per-minute scheduler closes the room (the creator can also close it early): pending submissions are finalised, certificates refreshed, and result emails sent.
- **Results for the creator**: leaderboard, per-participant scores, **Participants & scores** monitor page (who solved what, search/filter/CSV export), PDF/Excel room reports, per-participant PDFs, result-delivery status and retry of failed emails.
- **Results for the participant**: verified results, leaderboard, and a downloadable PDF certificate (completion required; if any test case passed, a participation certificate may be issued; ranked certificates only when all cases pass).

### 4.3 Daily Global Challenge

1. **Admin authors** the global challenge question and **publishes** it.
2. A scheduler derives a **24-hour cycle per day** (IST midnight → midnight), assigns the published question, and freezes the eligible roster at cycle start.
3. A candidate opens **Challenges** → **Today's CogniClash Challenge** → `/weekly-assessment`. They see today's question and their participation state; eligibility is enforced against the frozen roster.
4. The candidate **submits once per day**. The submission follows the same server-authoritative pipeline as battle rooms (nonce replay protection, desktop-or-local execution grant lifecycle, background verification worker, hidden cases graded but never shown).
5. **Scoring**: `points × passed / total`. One attempt per day per candidate.
6. **Rankings** per cycle:
   - **Individuals**: score → execution time → memory → name.
   - **Organisations**: member mean vs. cycle mean, ranked by score with completion rate and time/memory tie-breakers.
7. **Cycle end**: admin **finalizes** → rankings lock, certificates are persisted. Admins can **disqualify** a candidate (with a reason) before or after finalization.
8. Candidates and organisations can view rankings, history and download certificates.

### 4.4 How code is executed (server and desktop)

There are **two** execution paths; both end in a **server-authoritative** result.

**Path A — Server execution (web, and default):**

1. Submit creates a pending result with a nonce (replay-protected).
2. The backend composes a Java wrapper from the question signature and calls the isolated **Secure Code Engine** (separate service, port 8080) with the test inputs.
3. The engine runs each test case in isolation (time/memory limits) and returns raw per-test outcomes.
4. The backend normalises and sanitises those outcomes (strips expected outputs / hidden data), scores, and stores aggregated results.

**Path B — Desktop local execution (desktop app, for scalability + privacy):**

1. The desktop client sends a **desktop-execution** request; the server creates a short-lived **grant/nonce** bound to the user, room, question and code hash.
2. The desktop app runs the code with the **bundled local Java engine**, then posts the execution transcript back to **desktop-finalize**.
3. The server validates the nonce/grant (single use), checks the transcript, and recomputes the authoritative score. The client never reports the final score — it reports raw execution evidence that the server verifies.

Either way: compile errors, runtime errors, timeouts, malformed responses and runner failures are distinguished from wrong answers, and **failure never grants mastery, pass, or rank**.

### 4.5 Thrive — the Adaptive Learning Center

#### Student side

1. **Browse** published programs → modules (each module has its own price and publication status).
2. **Purchase** a module: create a purchase → pay via **Razorpay** → verify payment (or the Razorpay webhook) → the module becomes **entitled** to the student. Entitlement is tied to the module.
3. **Enter a topic** → the server starts a **learning session pinned to the published content version**. Later author edits create a new immutable version and never disturb an in-progress learner.
4. **AI tutor**: the tutor teaches the **current objective only**, using the admin-authored topic content and bounded session history. It decides *how* to teach based on the student's understanding evidence, but it can **never** award mastery.
5. **Tasks / evidence**: objectives are proven through tasks —
   - **Theory** tasks (explain, predict, correct, compare, apply) — evaluated by the model against the objective's criteria;
   - **Math** tasks — a **deterministic** engine (arithmetic, fractions/percentages, ratios, roots/powers, units, tolerances, equivalent expressions);
   - **Java** tasks — executed only through the isolated runner; hidden test inputs/outputs never appear in student APIs.
6. Mastery of an objective requires **server-validated evidence** that cites the objective's approved criteria and threshold (and prerequisites must be satisfied first). Objective states are tracked per objective; completing the topic is decided by the server.
7. **Module completion** = all topics complete + required exercises + (if configured) the module assessment passed. On completion a **certificate** is generated, emailed, and downloadable (PDF).
8. The student UI shows objectives progress, prerequisite locks, topic advancement, and completed-topic state; optional voice input/output is provided by the desktop app.

#### Admin authoring side (SUPER_ADMIN)

1. **Create program → modules → topics**, each topic with ordered **objectives**, **mastery criteria**, prerequisite links, misconceptions and tasks.
2. **AI can propose** a topic draft (title, outcomes, content) and a **tutor/task preview**, but nothing reaches students until the admin reviews, edits and publishes. AI output is validated server-side and is never auto-saved or auto-published.
3. **Publish / unpublish**: publishing freezes an immutable version. Editing after publish creates a new version. Archiving keeps purchases, progress and certificates intact.
4. **Admin view specifics**: program/module ordering, topic ordering, purchase/entitlement management, AI-usage/cost tracking, completion monitoring.

---

## 5. Certificates

| Source | Issued when | Who can download |
|---|---|---|
| Battle Room | Room closed + participant completed (ranked/passed rules apply) | Participant (token / "my certificates"), creator (reports) |
| Daily Global Challenge | Cycle finalized | Candidate, organisation, admin |
| Thrive (Learning) | Module requirements verified | The student who earned it |

Certificates are stored server-side and issued only for eligible, finalized results (disqualified / incomplete / zero-pass candidates are excluded). Deleting a certificate is allowed for the owner; it does not delete other records.

---

## 6. Integrity & anti-cheating (summary)

- **Browser proctoring**: `ProctorGuard` blocks and records fullscreen exit, tab switch, window blur, copy/paste/cut outside the editor, context menu, DevTools shortcuts.
- **Server-side risk scoring**: weighted events → risk score capped at 100 → LOW / MEDIUM / HIGH, surfaced to the creator.
- **Moderation action**: `FLAG` marks for review; `DISQUALIFY` zeroes the score and removes ranking/certificate eligibility.
- **Editor analytics** (aggregate metrics only — typing speed, corrections, mouse activity, paste counts) for automation suspicion.
- **Audit log** with request correlation (`X-Request-Id`).
- **Trust boundary**: client-reported scores/results/mastery are rejected; hidden test cases and reference solutions never leave the server.

---

## 7. Scalability & safety (for 100+ concurrent users behind one institution NAT)

- **Per-user rate limiting**: general, execution, submission, join, tutor and report limiters key on the **user id** (derived from the bearer token), so many students behind a single IP are not throttled as one client.
- **Account-aware auth limiters**: login, OTP, resend and password reset are keyed by **account + IP**, so one organisational IP can have many simultaneous users while a single account is still brute-force limited.
- **Polling-safe reads**: the leaderboard uses a short in-memory poll cache; live-battle polling is staggered with per-client jitter and only while the tab is visible; the connection pool and server timeouts are tuned.
- **Stateless auth** (JWT) + server-side session records; horizontal scaling is supported by the API.
- **CORS allowlist**: only the configured website origins and the known desktop schemes (`codeclash://app`, `cogniclash://app`) are allowed; opaque `null` / `file://` / other unexpected schemes are rejected even with credentials.
- **Security middleware**: Helmet (CSP/HSTS), body size limit (1 MB), input sanitisation, secure error handling that doesn't leak internals.

---

## 8. Backend API surface (summary)

| Area | Base path | Main operations |
|---|---|---|
| Auth | `/api/auth` | register/OTP, verify, resend, password login, password reset, refresh, sessions, profile |
| Battle Rooms | `/api/battle-rooms` | authoring helpers (`generate-signature`, `generate-starter`, `generate-outputs`, `validate`), create/update/start/join/close/reuse/delete, `run`, `submit`, `desktop-execution`, `desktop-finalize`, `end`, leaderboard + public leaderboard, my-result, participants monitor, allowlist, reports (PDF/Excel) |
| Daily Global Challenge | `/api/weekly-assessments` | current, submit/retry/recoverable, history, organization history, rankings, certificates, organisation profile, admin cycles/roster/questions/finalize/disqualify, admin organisations/candidates |
| Thrive | `/api/learning` | programs, purchases (+ verify + webhook), dashboard, sessions & tutor messages, topic/module completion, assessment, exercises, certificates; admin programs/modules/topics (order, status, versions, proposals, preview), purchases |
| Code execution | `/api/execute` | nonce, run (visible cases), submit (all cases, nonce), engine health |
| Integrity | `/api/assessment-integrity` | record events, per-assessment risk reports |
| Leaderboard | `/api/leaderboard` | global user ranks, challenge leaderboard |
| Platform | `/api/platform` | public stats/partners, creator profile |
| Health | `/api/health` | 200 only when MongoDB is connected |

Authorisation is enforced on the server: `authenticate` (JWT) + `requireAssessmentRole(...)` + per-controller ownership checks (e.g. only the room creator or a super admin can view a room's participants).

---

## 9. Data model (main collections)

- **Users** (`User`) — role, creatorType, verification, organisation; **sessions** for refresh tokens.
- **Battle rooms** (`BattleRoom`) + **submissions** (`BattleRoomSubmission`) + **nonces** (`Nonce`) + certificates.
- **Daily challenge**: cycles (`WeeklyCycle`), roster (`WeeklyRosterEntry`), submissions (`WeeklySubmission`), certificates (`WeeklyCertificate`).
- **Challenges** (`Challenge`) — the global/daily question bank (visible/hidden tests, reference solution).
- **Thrive**: `LearningProgram`, `LearningModule`, immutable versions (`LearningModuleVersion`, `LearningTopicVersion`), `LearningProgress` (objectives + evidence), `LearningSession`, assessment attempts, purchases, payment events, AI usage, certificates.
- **Integrity**: `AssessmentIntegritySession`, violations/products analytics, audit logs.

---

## 10. Repository layout

```
backend/        Express API (routes, controllers, services, models, schedulers)
frontend/       React + Vite SPA (web and the renderer the desktop app loads)
desktop/        Electron shell (main, preload, local Java engine, speech worker, installer)
secure-code-engine/   Isolated Java execution service
docs/           Supporting docs (learning pilot readiness, etc.)
README.md       Technical overview
cogniclash.md   This product guide
```

---

## 11. Status keys you'll see

- **Battle room status**: `UPCOMING` → `ACTIVE` → `CLOSED`.
- **Submission status**: `PENDING` → `PROCESSING` → `COMPLETED` → (or `DISQUALIFIED`, `ERROR`).
- **Question verification**: `PENDING_VERIFICATION` → `VERIFYING` → `VERIFIED` / `ERROR`.
- **Candidate access**: `OPEN` (anyone with key) / `ALLOWLIST` (specific emails).
- **Moderation action**: `FLAG` / `DISQUALIFY`.