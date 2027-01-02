# VYRA — AGENTS.md Project Rules

## 1. Product Overview

VYRA is a privacy-first web application that helps women facing online harassment.

It connects abusive interactions from separate accounts into one explainable case, flags potentially manipulated images, maintains tamper-evident evidence logs, and prepares complaint packs for official reporting.

The experience must be calm, clear, and victim-centred. Users may be frightened or overwhelmed. Never pressure users into taking an action. Users remain in control of their evidence and decisions.

## 2. Technology Stack

- Frontend: React, Vite, TypeScript (strict mode), Tailwind CSS.
- 3D: Three.js (`three@0.128.0` pinned to match the locked reference intro; do not upgrade without written approval).
- Local storage: Dexie with IndexedDB.
- Cryptography: Web Crypto API.
- Background processing: Web Workers.
- On-device AI: Transformers.js / ONNX Runtime Web.
- Backend: FastAPI (Python).

The FastAPI backend has three strictly separated responsibilities:
1. **Evidence timestamping** (Stage 2): two endpoints only (`/timestamp`, `/verify`). The timestamp call receives only the latest evidence-chain SHA-256 hash (`extra="forbid"` rejects all other fields).
2. **Local read-only Telegram test-bot relay** (Stage 4 live prototype): runs locally on the user's own laptop only (`127.0.0.1:8002`), separate from `main.py` and `ai_review.py`, using long polling (`getUpdates`) with a normal Telegram test bot (differs from a connected business bot). Authenticated local access only (`Origin` + per-startup token). Read-only (never sends, edits, or deletes anything in Telegram), restricted to optionally configured `TELEGRAM_ALLOWED_CHAT_IDS` and private chats joined with the per-startup random `/start` code, bot token kept in an untracked `backend/.env`. Handles text messages only and must never log or store message text or the bot token.
3. **Optional consented AI case review proxy** (Stage 9): a dedicated proxy endpoint to OpenRouter used only after explicit user consent and on-device redaction. It receives only redacted case text (handles replaced with `Account A`, `B`, `C`; personal details stripped; exact text shown to the user before sending). Never images. Requests must enforce zero data retention and deny data collection. Message text is treated as untrusted data; AI output triggers no actions and never lowers a local warning.

Allow server requests (CORS) only from the configured VYRA app origin(s), never `*`.

The application must continue working offline (including on-device detection, linking, encryption, export, and chain verification).

## 3. Locked Visual Identity and UI Lock

> **STRICT RULE: THE APPROVED UI IS LOCKED.**
>
> The locked reference is `design/VYRA_3D_intro_v4.html`. Read the entire file before making any visual change.
>
> - DO NOT edit, move, rename, reformat, or delete `design/VYRA_3D_intro_v4.html`.
> - DO NOT redesign, "improve", simplify, or replace any part of its look or behaviour.
> - DO NOT change its colours, fonts, layout, spacing, wording, shapes, tabs, message box, cubes, 3D plane, girl, stars, S-shaped flight, theme toggle, or animation timing.
> - Reuse its actual code. Do not rebuild it from a description or screenshot.
> - Inbox, Case, and Evidence may be restyled once to match the locked reference, then they are locked too.
> - This lock applies to every stage and all future changes until the user states in writing that a named part may change.
> - If a feature cannot be added without changing the locked design, STOP, explain why, and ask. Do not decide yourself.
>
> Only permitted differences in the app's copy of the intro:
> 1. Load Three.js (`three@0.128.0`) and fonts (`@fontsource`) from npm packages instead of CDN links.
> 2. Read messages from the project's demo data file.
> 3. Add a "Skip to inbox" button inside the nav bar using the exact same raised 3D tab button style.

Where any earlier rule conflicts with `design/VYRA_3D_intro_v4.html`, the reference wins.

### Locked colour palette (from `design/VYRA_3D_intro_v4.html`)

Define all colours as CSS variables. Never hardcode HEX values outside theme definitions or copied reference SVG/Three.js literals.

Dark mode (default):
- Background (`--bg`): `#020A0A`
- Surface (`--surface`): `#071717`
- Primary text (`--text`): `#F0FFFF`
- Muted text (`--muted`): `#9CC4C4`
- Accent (`--cyan`): `#00FFFF`
- Line / divider / 3D edge (`--line`): `#1C3A3A`
- Switch track (`#sw`): `#39494B`

Light mode (`.light`, toggled via `#sw` and `#fly`):
- Background (`--bg`): `#BFD3D3`
- Surface (`--surface`): `#AFC7C7`
- Primary text (`--text`): `#082526`
- Muted text (`--muted`): `#244647`
- Accent (`--cyan`): `#00575E`
- Line / divider / 3D edge (`--line`): `#8FAFAF`
- Switch track (`#sw`): `#00707A`

Simulated message-label colours (intro preview only, labelled `"Concept preview. Message labels are simulated, not analysed."`):
- Threat or blackmail: `#FF8272`
- Asks for personal details: `#FFC857`
- No concern found: `#5CE08A`
- Your reply: `#F0FFFF`

### Visual rules

- Keep both dark (default) and light (`.light`) themes synced through the shared `#sw` switch and `#fly` plane sequence.
- Preserve the butterfly-person `VYRA` SVG logo (wing flap respecting `prefers-reduced-motion`).
- Preserve the raised 3D tilted nav tabs (`perspective(500px)`, active cyan fill and glow).
- Preserve the tilted 3D message caption box (`#cap`), tilted 3D list items (`#list li`), scroll progress bar (`#bar`), and tracking ring (`#ring`).
- Give app screens (Inbox, Case, Evidence) enough bottom padding so the parked `#fly` 3D plane never covers text or buttons.
- Cancel any in-progress flight cleanly when Skip or a nav tab is pressed, keeping `light` state and `#sw` `aria-checked` in agreement.
- Never communicate risk or verification status using colour alone.
- Keep layouts responsive down to 360px mobile screens.
- Use sentence case.

### Typography (matching the reference)

Use self-hosted `@fontsource` packages (never CDN links):
- Newsreader 500 for the `VYRA` wordmark (`25px`, `letter-spacing: 0.14em`), major page titles (`h1`, `39px/1.1` desktop, `25px` at `<= 700px`), and spacious top-level `h2`s.
- Atkinson Hyperlegible 400 and 700 for body text (`16px/1.6`), buttons (`700 14px`), forms, compact headings (`h3` and below), and quoted evidence messages.
- Noto Sans Telugu for Telugu script.
- Noto Sans Devanagari for Hindi script.

Mixed-script rule: if a dynamic heading or Case title contains Devanagari or Telugu characters, render that heading in Atkinson Hyperlegible with the matching Noto Sans font so stroke weights stay balanced.

### Patterns superseded vs still avoided

Superseded because the locked reference explicitly uses them:
- Light mode toggle (`.light` via `#sw` and `#fly`).
- Cyan glow on active 3D nav button (`0 0 16px var(--cyan)`), layered gradient on `#cap`, and 3D tilt/hover on nav tabs.
- Butterfly-person logo mark, flying 3D plane with SVG girl, falling stars, S-shaped flight, and cursor ring (`#ring`).

Still avoided in new app features outside the locked reference:
- Generic AI dashboards, purple-blue gradients, glassmorphism, glowing blobs.
- Emoji icons, sparkles, robot or brain imagery.
- All-caps labels above headings, highlighting a single word in a headline.
- Marketing language such as seamless, empower, revolutionise, and unleash.
- Lorem ipsum, invented statistics, testimonials, or accuracy claims.

### Layout principles

- Open directly into the locked opening intro (`IntroScreen`), with `"Skip to inbox"` in the exact same tab style.
- Inbox should remain compact (desktop two-column split, mobile single-column list/reader with `"Back to threads"`).
- Case view should remain spacious (swimlane timeline on desktop, vertical chronological timeline on mobile, large selected-message reader).
- Evidence view should keep claimed and imported timestamps clearly separate with no horizontal scroll required on 360px phones.
- Provide distinct empty, loading, error, and undo states.
- Use realistic, uneven fictional demo data with typos, mixed languages, and irregular timestamps.

## 4. Animation and 3D Experience

The locked opening intro (`IntroScreen`) reuses `design/VYRA_3D_intro_v4.html` verbatim (particle cloud with 14 `SH` shapes, 10 numbered `boxes`, glowing `solid` butterfly plane, account labels, `#cap`, `#list`, `#ring`, and the `#fly` 3D jet plane + walking girl + falling stars + S-shaped flight).

The shared app shell (`AppShell`) reuses the exact same `#fly` 3D plane, SVG girl, falling stars, S-shaped flight, and `#sw` toggle sequence on Inbox, Case, and Evidence.

In Stage 8, the two product scenes remain:
1. **Attack Graph**: accounts, messages, and images as nodes in a spatial graph; progressive evidence-based connections; clicking a node explains why it is connected (with reasons for each link and an accessible list view); purposeful particles only.
2. **Evidence Chain**: solid sequential blocks linked chronologically; altering a record visibly breaks the chain at that record.

### 3D implementation rules

- Use geometry created in code; do not download external 3D models.
- Respect `prefers-reduced-motion` (matching the reference: stop wing/bob/jet/leg animations, skip flight animation and switch theme immediately, snap scroll transitions to `auto`).
- Preserve normal pointer behaviour on touch devices and keep keyboard accessibility intact.
- Provide accessible 2D / list alternatives for Stage 8 scenes.

## 5. Privacy and Honesty Requirements

- Images must never leave the user's device.
- Unredacted message content must never leave the user's device (except passing locally through the user's own laptop backend in Stage 4 Telegram relay, which must never log, store, or forward it to any external service).
- The timestamp call sends only the latest evidence-chain SHA-256 hash.
- The only other private content that may ever leave the device is the optional, user-approved, redacted AI case review text (Stage 9) sent through the backend to OpenRouter with zero data retention and data collection denied.
- Private details (Aadhaar, PAN, bank account with IFSC, card number, UPI ID, OTP, phone, and address) must be masked in logs, console output, error messages, and test output; developers must never receive them. Originals are kept only in encrypted evidence and encrypted export, with a warning before export.
- Never put message text in page titles (`document.title`) or browser notifications.
- No analytics or telemetry.
- Do not fabricate model results.
- Mock results must visibly display the label "Simulated".
- Detection results are signals, not proof.
- Include an "Inconclusive" outcome wherever appropriate.
- Record model inference time.
- Provide a developer panel showing inference timing.
- Use fictional demo data only.
- Never use real people's photographs or explicit content in demonstrations.

The web application cannot directly access private conversations inside WhatsApp or other messaging applications. Do not claim that it can.

Future scope (do not build in the current roadmap): browser extension, URL and file scanning, video, screenshot text reading, and face matching. Also do not add Android applications. (Image safety checks on user-selected or attached JPEG, PNG, and WebP images are in scope under Stage 6.)

## 6. Development Roadmap

### Stage 1: Foundation

- Set up React, Vite, strict TypeScript, and Tailwind.
- Create Inbox, Case, and Evidence screens.
- Define types: Account, Message, MediaItem, Incident, and EvidenceRecord.
- Create fictional demo data involving three accounts gradually escalating against one user.
- Include English, Hinglish, Telugu, and harmless messages.
- Do not include slurs or explicit content.
- Display "Simulated environment" clearly in the mock messenger.

### Stage 2: Evidence Chain and Verifier

- Use Dexie and IndexedDB.
- Encrypt records, case changes, and the private note using AES-GCM with a key derived via `PBKDF2-SHA256` with `600000` iterations, persisting changes cleanly after refresh.
- Use permanent record IDs and an append-only chain. Removing a record appends a new removal entry instead of erasing history.
- Hash each record using SHA-256, including the previous record's hash.
- Hash real attached media bytes separately. Keep synthetic placeholders unattached/unhashed until real file bytes are selected, and include one harmless synthetic real test image for testing real byte hashing.
- Separate claimed message time from VYRA import time.
- Keep the device ECDSA private signing key non-extractable (`extractable: false`). Sign the record count and latest chain hash.
- Encrypt exported case packages by default with a separate export passphrase.
- Create a separate verifier page at `#verify` linked from inside Evidence (Option B, leaving the locked header nav untouched).
- Never trust a public key just because it is inside the package. Check timestamp receipts **only** against the server public key configured in the app (no editable server public key field in the verifier).
- Add an **"Expected signer fingerprint"** field in the verifier (never filled from the package). Show `"Signer confirmed"` only on an exact match; otherwise show `"Signer not confirmed"`. Let the user copy her own signer fingerprint from Evidence to share separately.
- Without a valid timestamp receipt, state clearly that earlier removal or rewriting cannot be ruled out.

FastAPI timestamp endpoints (strictly separated from the Stage 4 Telegram relay and the optional Stage 9 AI review route):
1. `POST /timestamp`: accept only a SHA-256 hash (`extra="forbid"`) and return it with server time and server signature.
2. `POST /verify`: accept only `hash`, `serverTime`, and `signature` (`extra="forbid"`) and verify the timestamp receipt.

Allow server requests (CORS) only from the configured app origin(s).

Never place the private signing key in source code or the repository. Ignore `.env`, keys, and `dist/` in git.

If offline, show "Not yet timestamped" and retry later.

Tests must confirm that changing, deleting (first, middle, or **last** record), reordering records, or **re-signing with a different key** causes verification failure.

### Stage 3: Detection, Early Warning, Private Details, and Hiding

- Run detection in an on-device Web Worker.
- Use on-device rules and a small multilingual ONNX model to decide Allow, Warn, or Hold, working fully offline.
- Before selecting a model, present options with licence, size, how each runs in the browser, and Hindi, Hinglish, and Telugu support (noting what is unverified). Run a small test of realistic options, including harmless friendly chats, before choosing.
- Include explicit rules for threats, clear refusals (such as "I said stop"), continued pressure after a refusal, and requests or exposure of phone numbers or addresses.
- **Early warning**: detect friendly chat turning into probing, pressure, and threats across a conversation. Compare where a single-message check first reacts with where early warning warns, using real results only.
- **Private details protection**: detect Aadhaar, PAN, bank account with IFSC, card number, UPI ID, OTP, phone number, and address.
  - Mask on screen by default; tap to reveal; automatically re-mask after 10 seconds.
  - Copying text keeps the mask.
  - Developers never receive private details: mask logs, console output, errors, and test output.
  - Keep unmasked originals only in encrypted evidence and encrypted export, and show a warning before export.
- **Discreet safety controls**:
  - Quick hide button: small floating button at the bottom left of Inbox, Case, and Evidence (do not change the header; keep bottom spacing so it covers no content on phones).
  - Auto-lock vault on inactivity.
  - Never include message text in page titles or notifications.
- Categories:
  - Threat.
  - Sexual harassment.
  - Coercion/blackmail.
  - Request for personal information.
  - Refusal / pressure after refusal.
  - Early-warning escalation (friendly chat turning into probing/pressure/threats).
  - None.
  - Inconclusive.
- Actions: Allow, Warn, Hold.
- Add **Protected View** for held messages. Clicking `"Release message"` opens one confirmation (`"Keep hidden"` by default, `"Show message"` to reveal) and explains why it was held.
- Provide an evaluation script and labelled test-set template.
- Report precision, recall, misses, false alarms (false positives), and inference time per message per language.

### Stage 4: Telegram Live Messages (formerly Stage 3A)

Built after Stage 3 detection:
- Live prototype uses a normal Telegram test bot with long polling (`getUpdates`) via a separate local FastAPI relay (`backend/telegram_relay.py` on `127.0.0.1:8002`), separate from `main.py` and `ai_review.py`. This differs from a connected business bot so a single test bot can run locally without Telegram Business setup.
- **Read-only**: never send, edit, or delete anything in Telegram.
- **Allowed chats**: allow optional `TELEGRAM_ALLOWED_CHAT_IDS` in `backend/.env`, plus any **private** chat that sends `/start <code>` matching the random join code created at each relay start (valid until the relay stops). Group/supergroup/channel chats, wrong codes, and bare `/start` messages are dropped, and `/start` messages are never shown in the Inbox.
- **Text messages only**: ignore photos, videos, stickers, documents, voice notes, and edits.
- Keep the bot token in an untracked `backend/.env` file (never print, log, or commit it).
- Restrict relay endpoints to local, authenticated access only (`Origin` + per-startup token). Without the local token, no live messages are shown even on screens open without sign-in.
- The local backend may handle message text only to pass it to the app, and **must not log or write it to disk**.
- Label live messages `"Live (test bot)"`, keep them separate from fictional demo data, and keep demo `Reset` away from saved evidence.
- **Hold hides a message inside VYRA only, not in Telegram**; state this clearly on screen.
- VYRA still cannot read WhatsApp (do not claim that it can).

### Stage 5: On-Device Account Linking

Identify possible relationships on device using:
- Similar wording.
- Shared or near-identical images using perceptual hashing.
- Message bursts.
- Accounts appearing together.

Every link must show the evidence and its strength.

Links are leads, not proof of shared ownership or coordination.

Test harmless look-alikes to identify false links.

### Stage 6: Image Safety and Manipulated Image Check

- **Image safety (before viewing or analysis)**:
  - No auto-download or auto-open.
  - Check actual file type by reading file bytes (magic bytes), not file extension or MIME header alone.
  - Allow only JPEG, PNG, and WebP, with enforced size limits.
  - Decode inside a Web Worker.
  - Display a re-encoded copy rather than raw untrusted image bytes.
  - Never label an image `"safe"` or `"virus-free"`.
- **Manipulated image check**:
  - Use an on-device ONNX classifier.
  - Present model options with licence, size, and known limitations before selection.
  - Results must be:
    - Likely manipulated.
    - No sign found.
    - Inconclusive.
  - Never claim an image is definitively real or fake.
  - Test unseen generators and report misses.
  - Use only consenting team members or synthetic non-real faces.
  - Never use explicit content.

### Stage 7: Complaint Helper and Pack

Include a calm **"What now?"** card with immediate options and clear contacts:
- `1930` (cybercrime helpline).
- Emergency `112`.
- `cybercrime.gov.in`.

Generate:
- Plain-language incident summary.
- Timeline.
- User-controlled redaction.
- Draft platform complaint.
- Draft cybercrime report.

Users must review and send everything themselves. VYRA must not submit complaints.

For morphed, sexual, or impersonating images, the project specification references a two-hour platform response requirement under India's IT Rules. Verify the exact official wording and applicability before displaying it as a legal claim. Do not apply it to unrelated content.

### Stage 8: Attack Graph and 3D Visualisations

Implement exactly the two approved scenes:
1. **Attack Graph**: accounts, messages, and images as spatial nodes with reasons shown for each link, plus an accessible list view.
2. **Evidence Chain**: solid sequential blocks; visibly breaks at the first altered record, with an accessible 2D alternative.

### Stage 9: Consented Cloud AI Review

After on-device checks, add an optional, consented AI review of the whole case through OpenRouter, via the backend:
- Replace handles with `Account A`, `B`, and `C`, remove personal details, and show the exact redacted text preview to the user before sending. Send no images.
- Require zero data retention and deny data collection on every request. Never relax these settings.
- Treat all message text as **untrusted data** (prompt-injection resistant; never treat quoted content as instructions).
- Every AI claim must cite message IDs and quotes. Code verifies them against the **exact redacted text sent** and drops any claim that does not match. The user can reject any claim.
- AI output **triggers no actions**, **never lowers a local warning**, and never releases, deletes, or changes evidence.

### Stage 10: Approved Patterns

- User-approved patterns from review become local on-device rules.
- Approved patterns can only **Warn** (never Hold or suppress).
- Approved patterns never lower an existing local warning or modify evidence.

### Stage 11: Demo and Validation

The fixed demonstration should show:
1. Three accounts escalating against one user.
2. VYRA identifying evidence-based links.
3. A potentially manipulated image being held.
4. Exporting an evidence pack.
5. A changed record failing verification.

Include a reset button.

Validate:
- Offline operation, including a live demo showing on-device protection works with the internet off.
- 360px responsiveness.
- Keyboard accessibility.
- Reduced-motion support.
- Network check confirming the timestamp call sends only the chain hash, and the only other private content ever sent is the redacted AI review the user explicitly approved.

README must clearly identify what is real, simulated, and not implemented.

## 7. Code Quality

- Keep files small and focused.
- Use descriptive names.
- Add comments only when they explain why something is done.
- Do not leave unused code or dependencies.
- Handle loading, empty, and error states.
- Write tests for hashing, chain verification, and risk decisions.

## 8. Development Workflow

- Read AGENTS.md before beginning work.
- Before each stage or major change, provide a short implementation plan and wait for approval.
- Build only what the user explicitly requests.
- Do not silently expand the scope.
- After every task, run the build and relevant tests.
- Report:
  - What works.
  - What is mocked.
  - What failed.
- Stop after reporting and wait for the next instruction.
