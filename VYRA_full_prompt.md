# VYRA Full Project Plan and Specification

This file mirrors the approved roadmap in `AGENTS.md` (with the Stage 2–10 security, privacy, and workflow updates). The locked visual reference remains `design/VYRA_3D_intro_v4.html`.

## Current state
- **Locked intro & shell**: Done (`design/VYRA_3D_intro_v4.html`, `IntroScreen`, `AppShell`, `ButterflyLogo`, `FlyingPlaneController`, `three@0.128.0`).
- **Stage 1 (Foundation)**: Done (`Inbox`, `Case`, `Evidence`, multilingual editable demo data, `skewY(-0.8deg)` 3D Inbox slabs, matching reply boxes, swimlane/vertical Case timeline, responsive Evidence ledger).
- **Stage 2 (Evidence chain and verifier)**: Done (`46d8261`: encrypted Dexie vault, append-only SHA-256 chain, non-extractable ECDSA P-256 signer, queued atomic saves, integrity lock, `#verify` page, FastAPI `/timestamp` and `/verify` endpoints, `46/46` npm tests and `6/6` pytest passing).
- **Next**: Stage 3 (detection with refusal tracking — plan awaiting approval), followed by Stage 3A (Telegram live messages).
- **Future scope**: Browser extension (not in current roadmap).

## Stage 2: Evidence chain and verifier
- **Navigation choice**: **Option B** (separate `#verify` verifier page linked from inside Evidence; locked header nav stays untouched).
- **Encrypted local vault (Dexie + IndexedDB)**:
  - Derive AES-GCM-256 key via `PBKDF2-SHA256` with `600000` iterations and a random 16-byte salt per vault.
  - Encrypt records, case changes (saved/removed items), and the private note so everything persists after refresh, encrypted.
  - Fresh 12-byte IV per encrypted record; never store the passphrase or raw derived key.
  - Clear warning when setting a passphrase that forgotten passphrases cannot be recovered. Provide a confirmed local vault reset.
- **Permanent append-only hash chain**:
  - Permanent record IDs assigned once and never reused or renumbered.
  - Removing a message or item appends a new removal record rather than deleting prior entries.
  - SHA-256 hash over canonical JSON including `previousHash`. Separate SHA-256 hashing over real attached media file bytes (keep synthetic placeholders unhashed; include one harmless synthetic real test image for testing real byte hashing).
  - Keep `claimedAt` strictly separate from `importedAt`.
- **Non-extractable device signing key & encrypted exports**:
  - Generate and store the device ECDSA P-256 private signing key as **non-extractable** (`extractable: false`) in IndexedDB.
  - Sign both the **record count** and the **latest chain hash**.
  - Encrypt exported case packages **by default** using a separate export passphrase (AES-GCM with `PBKDF2-SHA256`, `600000` iterations).
- **Independent verifier (`#verify`)**:
  - Never trust a public key solely because it is embedded inside a package.
  - Remove any editable server public key field from the verifier. Check timestamp receipts **only** against the server public key configured in the app.
  - Add an **"Expected signer fingerprint"** field (never pre-filled from the package). Show `"Signer confirmed"` only on an exact match; otherwise show `"Signer not confirmed"`.
  - Let the user **copy her own signer fingerprint** from Evidence to share separately.
  - Without a valid timestamp receipt, state clearly that **earlier removal or rewriting cannot be ruled out**.
  - Identify and name the exact **first broken record** and reason (changed content, deleted record, reordered records, or bad signature).
- **FastAPI timestamp service (`backend/`)**:
  - Strictly two timestamp endpoints:
    1. `POST /timestamp`: accepts only `{ "hash": "<64-hex>" }` (`extra="forbid"`), returns `hash`, `serverTime`, `signature`, `algorithm`.
    2. `POST /verify`: accepts only `{ "hash", "serverTime", "signature" }` (`extra="forbid"`), returns `{ valid, reason }`.
  - Allow requests (CORS) only from the configured app origin(s), never `*`.
  - Load private signing key solely from environment variables (`VYRA_TIMESTAMP_PRIVATE_KEY_PATH` or `VYRA_TIMESTAMP_PRIVATE_KEY_PEM`). Fail closed if missing.
  - Ignore `.env`, `backend/.env`, `backend/keys/`, `backend/.venv/`, and `dist/` in `.gitignore`.
  - Offline behaviour: mark `"Not yet timestamped"` and allow retrying later (sending only the hash).
- **Required tests**:
  - Changed record fails verification.
  - Deleting first, middle, or **last** record fails verification (signature covers record count and latest hash).
  - Reordered records fail verification.
  - **Re-signing with a different key** fails expected-signer verification / shows `"Signer not confirmed"`.
  - Wrong vault passphrase and wrong export passphrase both fail cleanly without leaking plaintext.
  - Altered media bytes fail verification.
  - Offline timestamp call returns `"Not yet timestamped"` and sends only `{ hash }`.
  - Backend pytest confirms CORS restriction, exact endpoint schemas, `422` on extra fields or bad hashes, and valid/tampered receipt checks.

## Stage 3: Abuse detection and refusal tracking
- Present small multilingual ONNX model options (licence, download size, how each runs in the browser, and Hindi, Hinglish, and Telugu support, noting what is unverified) before choosing.
- Run a small test of each realistic option, including harmless friendly chats, before choosing.
- Run **on-device rules and model** inside a Web Worker to decide **Allow**, **Warn**, or **Hold**, working fully offline.
- Rules cover threats, clear refusals (such as `"I said stop"`), pressure after refusal, and phone numbers or addresses.
- Categories: threat, sexual harassment, coercion/blackmail, request for personal information, refusal / pressure after refusal, none, inconclusive.
- Add **Protected View** for held messages. Release is always available with one tap and explains why it happened.
- Record inference time per message (shown in a developer timing panel).
- Provide evaluation script + labelled test-set template reporting precision, recall, misses, false alarms (false positives), and inference time per message per language.

## Stage 3A: Telegram live messages
Built after Stage 3 detection:
- Telegram connected business bot, with the FastAPI backend running locally on the user's own laptop.
- **Read-only**: never send, edit, or delete anything in Telegram.
- Only chats she explicitly allows.
- Bot token kept in an untracked `.env` file.
- Local, authenticated access only.
- The local backend may handle message text only to pass it to the app, and **must not log or store it**.
- **Hold hides a message inside VYRA only**; say so clearly on screen.
- Demo data stays as a separate, labelled mode.
- VYRA still cannot read WhatsApp.

## Stage 4: On-device account linking
- On-device linking only: similar wording, shared/near-identical images (perceptual hash), message bursts, and accounts appearing together.
- Every link shows evidence and strength, framed as leads rather than proof of shared ownership.
- Test harmless look-alikes for false links.

## Stage 5: Manipulated image check
- Present on-device ONNX classifier options (licence, size, known limitations) before choosing.
- Outcomes: `Likely manipulated`, `No sign found`, `Inconclusive` (never claim proven real or fake).
- Test unseen generators and report misses. Consenting team members' or synthetic non-real faces only; nothing explicit.

## Stage 6: Consented cloud AI review
- Optional, consented AI case review through OpenRouter via the FastAPI backend.
- Runs only after explicit user consent.
- Replace handles with `Account A`, `Account B`, `Account C`; strip personal details; show the **exact redacted text** before sending. **No images.**
- Require **zero data retention** and **deny data collection** on every OpenRouter request. Never relax these settings.
- Treat all message text as **untrusted data**.
- Every AI claim must cite **message IDs and exact quotes**. Code verifies both against the **exact redacted text sent** and drops any claim that fails verification.
- Users can reject any AI claim.
- AI output **triggers no actions**, **never lowers a local warning**, and **never** releases, deletes, or modifies evidence.

## Stage 7: Approved patterns
- User-approved patterns from review become local on-device rules.
- Approved patterns can **only Warn** (never Hold or suppress).
- Approved patterns never lower an existing local warning or modify evidence.

## Stage 8: 3D visualisations
- Implement exactly two approved product scenes (`three@0.128.0`) with accessible 2D alternatives:
  1. **Attack Graph**: accounts, messages, and images as spatial nodes; progressive evidence-based links; clickable explanation; purposeful particles only.
  2. **Evidence Chain**: solid sequential blocks; visibly breaks at the first altered record.
- Lazy-loaded, code-built geometry, paused offscreen, respects `prefers-reduced-motion`.

## Stage 9: Complaint pack
- Plain-language incident summary, chronological timeline, user-controlled redaction, draft platform complaint, and draft cybercrime report. Users review and send; VYRA submits nothing.
- Verify exact official wording and applicability of India's IT Rules 2-hour requirement for morphed, sexual, or impersonating images before displaying it as a legal claim. Never apply it to unrelated content.
- Provide `1930`, Emergency `112`, and `cybercrime.gov.in`.

## Stage 10: Demo and validation
- Demo reset button and fixed path: 3 accounts escalate -> VYRA identifies evidence-based links -> potentially manipulated image held -> export encrypted signed pack -> changed record fails verification.
- Validate:
  - Offline operation, including demonstrating protection works with the internet off.
  - `360px` responsiveness.
  - Keyboard accessibility.
  - Reduced-motion support.
  - Network check confirming the timestamp call sends **only the chain hash**, and the only other private content ever sent is the **redacted AI review the user approved**.
- README stating what is real, simulated, and not implemented.

## Future scope
- Browser extension (not part of the current roadmap).

## UI lock reminder
- Never edit, move, rename, reformat, or delete `design/VYRA_3D_intro_v4.html`.
- Keep existing locked palette, fonts, Intro, Inbox, Case, and Evidence styling unchanged. Reuse existing `.btn`, `.field-input`, `.evidence-drawer`, and `.state-panel` styles for any new Stage 3–10 controls, and list every visible addition for approval before coding.
