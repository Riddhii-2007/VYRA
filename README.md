# VYRA

VYRA is a privacy-first web application designed to help women facing online harassment document evidence, understand potential signals, and prepare complaint drafts on their own device.

## What is real today
- **Encrypted local vault (Stage 2):** Dexie / IndexedDB vault encrypted with AES-GCM (`PBKDF2-SHA256`, `600,000` iterations), append-only SHA-256 hash chain, non-extractable ECDSA P-256 device signing key, atomic single-transaction saves, integrity lock on mismatch, and encrypted exports.
- **Independent verifier (`#verify`):** Checks chain integrity, expected signer fingerprint confirmation, and timestamp receipts against the app-configured server public key.
- **Timestamping service (`backend/`):** FastAPI service with two endpoints (`/timestamp`, `/verify`, `extra="forbid"`) that receives only the latest chain SHA-256 hash.
- **On-device rule-based detection (Stage 3 Step 1):** Runs in a Web Worker for English, Hindi, Hinglish, Telugu, and mixed text. Covers threats, coercion, unwanted sexual requests, personal-info requests, clear refusals, pure closing replies after refusal, follow-up pressure/contact, sweet-talk turning into probing, private-detail masking (Aadhaar, PAN, bank/IFSC, card, UPI, OTP, phone, address), Protected View with confirmation, floating Quick hide, 3-minute inactivity auto-lock (including sleep/visibility wake checks), and real early-warning comparison.
- **Complaint helper (`#complaint`, Stage 7):** `"What now?"` contacts (`1930`, `112`, `cybercrime.gov.in`), factual summary and timeline, editable drafts kept in memory (never saved unencrypted), masked copy preview before pasting elsewhere, and selective scrubbing on auto-lock / Quick hide.
- **On-device account linking (Stage 5):** Structured leads from similar wording (requiring each account to have at least one `Warn` or `Hold` message), image references, and a combined timing signal (timing never creates a link alone).
- **Attack graph (`#graph`, Stage 8):** Lazy-loaded `three@0.128.0` graph showing every saved account, message, and image with structural lines distinct from lead lines, progressive evidence-order reveal with `Replay`, drag-to-rotate/zoom without auto-spin or moving particles, and an accessible `List view` default on phones and fallback when WebGL is unavailable.
- **Optional AI case review (`#ai-review`, Stage 9):** Redacts handles (`Account A`, `B`, `C`), display names (including inside message text), user-supplied extra words, and private details; strips all images/attachments; excludes held messages by default; requires explicit consent cleared whenever the preview changes; verifies every returned quote verbatim against the exact redacted text sent (dropping empty/too-short quotes and labelling survivors `AI interpretation`); and proxies through a separate local FastAPI service (`backend/ai_review.py` on `127.0.0.1:8001`) requiring exact `Origin`, a per-startup memory-only token, strict request/response/rate limits, and `provider: { zdr: true, data_collection: "deny" }`. Run `backend\.venv\Scripts\python.exe backend\check_zdr.py` with your `OPENROUTER_API_KEY` in untracked `backend/.env` to check live zero-data-retention models before setting `OPENROUTER_MODEL`.

## What is simulated
- All accounts, messages, threads, and placeholder images (`media-reused-01`, `media-notes-01`) are fictional demo data labelled **`Simulated environment`** / **`Simulated`**.
- Demo image links in the app currently use unhashed `Simulated` placeholder references.

## Known limits and not yet implemented
- **Real image perceptual hashing is not yet connected in the app UI.** The pure TypeScript `dHash` module (`src/linking/perceptualHash.ts`) is tested on resized and recompressed copies of `public/sample-test-image.png`, but demo image links still use unhashed placeholder references until image-safety checks and user-attached image hashing are wired in.
- **Not yet implemented:** on-device multilingual ONNX model evaluation (Stage 3 Step 2), local Telegram live messages relay (Stage 4), image safety checks and manipulated-image classifier (Stage 6), 3D Evidence Chain view (Stage 8), approved patterns (Stage 10), and final demo walkthrough validation (Stage 11).
- **Future scope:** browser extension, URL and file scanning, video, screenshot text reading, and face matching.
- **Platform notice:** VYRA cannot directly access private conversations inside WhatsApp or other messaging apps.
