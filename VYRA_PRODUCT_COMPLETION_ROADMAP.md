# VYRA — Product Completion Roadmap

> **Purpose:** Dependency-ordered plan to move VYRA from its verified baseline (**58/88 complete**, **38/38 test files**, **230/230 tests**) to the complete originally envisioned product, **keeping Browser Extension-to-web-app integration as the final phase**.
> **Read-only audit output:** No code was modified to produce this roadmap. Each phase requires explicit approval before implementation.

---

## Completed Foundation (Do Not Repeat)

- **Locked 3D Intro, AppShell, Inbox, Case, Evidence, Complaint, Attack Graph, Demo, Verifier** (`#verify`, `#complaint`, `#graph`, `#demo`).
- **Encrypted local Dexie vault** (AES-GCM-256, `PBKDF2-SHA256` 600k iterations, append-only SHA-256 chain, non-extractable ECDSA P-256 signer, atomic saves, integrity lock).
- **Rule-based detection & shadow progression** (EN/HI/Hinglish/TE/TE-Roman; H1–H3, M1–M3, L1–L3, Batch 1 P1–P4/P6 fixes).
- **Local Telegram test-bot relay** (`127.0.0.1:8002`, read-only incoming-only with disclosure & image fetch).
- **Phase 1 (Consistency & Reliability):** `sexual-te-roman` theme sync, `ScreenErrorBoundary` real retry, worker-backed `computeBlobDHash()`.
- **Phase 2 (M5-B Preparation):** 36-thread / 62-message unlabelled blind-review packet & `humanEval.ts` (human reviews pending).
- **Phase 3A & 3B (Research & Benchmark):** `Xenova/multilingual-e5-small` (INT8) selected as cautious pilot; `mDeBERTa` rejected (`FPR = 1.000`).

---

## Dependency Graph Overview

```text
  [P-A: Offline SW + Real dHash UI Wiring + AuthScreen Tests]
              │
              ├──────────────────────────────┐
              ▼                              ▼
  [P-B: M5-B Human Blind Review]   [P-C: Stage 6 Vision ONNX Eval & Worker]
              │                              │
              ▼                              │
  [P-D: Phase 3C E5-small Additive           │
        Worker + Cross-Lingual Linking]      │
              │                              │
              └──────────────┬───────────────┘
                             ▼
  [P-E: Stage 8 3D Evidence Chain + Stage 10 Approved Patterns + Case Archive]
                             │
                             ▼
  [P-F: Live Verification (Timestamp / AI ZDR / 360px / Axe / IT Rules Legal)]
                             │
                             ▼
  [P-G: Optional Inputs (Chat Export Import; defer OCR/Video/Face/URL)]
                             │
                             ▼
  [P-H: FINAL PHASE — Browser Extension ↔ VYRA Web App Integration]
```

---

## Phase-by-Phase Plan

### Phase P-A — Close Existing Wiring & Offline Gaps *(Small, Low Risk, High Impact)*
**Inventory items:** #26, #36, #37, #84, #86
**Dependencies:** None (all core helpers already exist).

1. **Wire `computeBlobDHash()` into real media workflows** (`src/App.tsx`, `src/storage/evidenceDb.ts`):
   - Compute `dHash` inside `imageSafety.worker.ts` when a user attaches a real image in Evidence or imports a Telegram image.
   - Store encrypted `dHash` alongside media metadata and pass `realImageHashes` into `computeAccountLinks()`.
   - Keep demo placeholder images explicitly unhashed (`Simulated`).
2. **Add Service Worker / offline asset precaching** (`vite.config.ts` / SW plugin — requires approval):
   - Precache app shell, fonts, CSS, workers, and all 8 lazy-loaded secondary screen chunks so cold-start offline navigation succeeds without hitting `ScreenErrorBoundary`.
   - Keep explicit Cache Storage versioning ready for opt-in ONNX model weights in P-C / P-D.
3. **Add `AuthScreen` test coverage** (`src/auth/AuthScreen.test.tsx`):
   - Verify sign-in/sign-up toggle, mismatch validation, error mapping, and unconfigured-Firebase message without requiring live network.

**Exit criteria:** Attached resized image copies link automatically via real `dHash` in UI; fresh production preview navigates every screen offline; `AuthScreen` unit tests pass.

---

### Phase P-B — Complete M5-B Independent Human Blind Evaluation *(Runs in Parallel — Human Track)*
**Inventory items:** #22 (and validates #19)
**Dependencies:** None (packet & validator already ready).

1. Recruit **≥2 independent reviewers** (ideally bilingual EN/HI/TE) who have **not** read `rules.ts`, `progression.ts`, or `M5B_COVERAGE_MANIFEST.json`.
2. Distribute only `docs/evaluation/M5B_BLIND_REVIEW_PACKET.json` and blank copies of `M5B_REVIEWER_WORKSHEET_TEMPLATE.json`.
3. Adjudicate disagreements separately; validate with `importBlindReviewBundle()`.
4. Populate `STAGE_EVAL_BLIND_SET` in `src/detection/stageEvalDataset.ts` and record baseline metrics via `evaluateHumanBlindReview()`.

**Exit criteria:** `reviewerCount >= 2`, `status: 'completed'`, honest per-language/per-category/stage baseline recorded **before** shipping ML detection.

---

### Phase P-C — Stage 6 Manipulated Image Classifier (Research → Pilot → Worker)
**Inventory items:** #38, #39
**Dependencies:** P-A (offline caching architecture); explicit user approval before choosing a model (`AGENTS.md`).

1. **P-C1 Research & Benchmark (isolated scratch, no app changes):**
   - Present 2–3 compact quantized ONNX image-manipulation / deepfake classifier candidates with licence, size, browser WASM runtime, and known limitations.
   - Benchmark on synthetic / consenting team-member non-real images (including **unseen generators**), reporting misses honestly.
2. **P-C2 Integration (after approval):**
   - Add dedicated `imageCheck.worker.ts` operating **only on re-encoded safe pixels** from `imageSafety.worker.ts`.
   - Replace `MediaItem.manipulationResult: null` with `{ outcome: 'likely_manipulated' | 'no_sign_found' | 'inconclusive', modelId, inferenceMs }`.
   - Never claim an image is definitively real or fake; update `DemoScreen` Step 3 only when backed by real inference.

**Exit criteria:** Real on-device classification runs offline on user-selected JPEG/PNG/WebP images; unseen-generator misses documented honestly.

---

### Phase P-D — Phase 3C/3D: Integrate `Xenova/multilingual-e5-small` (INT8) Additively
**Inventory items:** #15, #16, #21, #29
**Dependencies:** P-A (Service Worker / Cache Storage); ideally P-B (to compare against human-reviewed ground truth!).

1. **Explicit user-triggered model download + local cache** (~135 MB pinned SHA `761b726dd34fb83930e26aab4e9ac3899aa1fa78`, MIT). Zero auto-download on startup.
2. **Dedicated `mlInference.worker.ts`:**
   - Strictly additive beside `detection.worker.ts`: **never** lowers or suppresses rule-based `warn`/`hold`.
   - Combines E5 cosine margin with existing benign-context guards (`BENIGN_CELEBRATION_CONTEXT`, `BENIGN_DEADLINE_CONTEXT`) and outputs an **`inconclusive`** band for overlapping scores (`[-0.005, +0.013]` in Phase 3B).
   - Surface separately as *"On-device ML signal (lead, not proof)"* with real WASM timing in the developer timing panel.
3. **Real Chromium WASM benchmark:** measure actual browser cold-load, warm inference latency, and peak memory on laptop + low-end phone profile.
4. **Opt-in cross-lingual semantic account linking (Phase 3D):** reuse the **same** cached E5 session inside `accountLinker.ts` (strict high cosine threshold ≥ 0.84 + active-risk gating + non-proof framing).
5. **Re-evaluate against M5-B:** prove recall improvement on subtle surveillance & veiled threats without unacceptable false positives on benign chats.

**Exit criteria:** Browser WASM offline inference verified; zero suppression of rules; M5-B comparison report published. *(If real-world FPR proves too high, keep opt-in experimental or revisit fine-tuning `google/muril-base-cased` on M5-B data.)*

---

### Phase P-E — Remaining Core Stage 8, Stage 10 & Case-Control Features
**Inventory items:** #19 (optional UI surfacing), #70, #71, #72, #76, #80
**Dependencies:** Locked UI check/approval before any visible header/layout additions.

1. **Stage 8 Scene 2 — 3D Evidence Chain (`EvidenceChain3D.tsx`):**
   - Lazy-loaded `three@0.128.0` solid sequential blocks representing chain entries, visibly breaking at the first altered/missing record, paired with an accessible 2D list alternative.
   - Reuse inside `EvidenceScreen` and `DemoScreen` Step 5.
2. **Stage 10 — Approved Patterns (`Warn`-only local rules):**
   - Encrypted `approvedPatterns` store inside `evidenceDb.ts`.
   - UI letting the user approve a pattern from AI review / case review into a local **Warn-only** rule (never `Hold`, never lowers existing warnings, never alters evidence).
3. **Case retention & archive controls:**
   - Explicit archive/delete-from-view confirmation per case while honestly documenting append-only chain preservation.
4. **Optional progression summary surfacing:**
   - Only if approved under UI lock, show concise non-proof stage context (`progression.explanation`) inside Case/Evidence details.

**Exit criteria:** `EvidenceChain3D` visibly breaks on tamper & falls back cleanly without WebGL; Stage 10 patterns persist encrypted and can only `Warn`.

---

### Phase P-F — Live End-to-End Verification, Legal Check & Stage 11 Validation
**Inventory items:** #23, #61, #67, #85
**Dependencies:** Features from P-A through P-E stabilized.

1. **Live Timestamping verification (#61):** run `backend/main.py` with test keypair, configure server public key in app env, verify offline `"Not yet timestamped"` → online retry roundtrip, capture network trace proving only `{ hash }` leaves the device.
2. **Live AI Case Review ZDR verification (#23):** run `backend/check_zdr.py` with user key, verify live `POST /ai-review` enforces `zdr: true` / `data_collection: "deny"`, confirm hallucinated quote gets dropped, confirm zero image bytes sent.
3. **IT Rules 2-hour legal wording verification (#67):** verify exact official Indian IT Rules text and scope before showing any legal timeline claim (apply strictly to morphed/sexual/impersonating images only).
4. **Full Stage 11 UX/Accessibility pass (#85):** `360px` phone layout, keyboard-only traversal, `prefers-reduced-motion`, Axe/ARIA contrast audit, and README refresh separating *real*, *simulated*, and *future scope*.

**Exit criteria:** Every implemented-but-unverified feature has recorded live verification evidence.

---

### Phase P-G — Optional Additional Inputs & Out-of-Roadmap Future Scope
**Inventory items:** #4, #5, #40, #42, #88 (and #6 Telegram outgoing note)
**Dependencies:** Core Stage 1–11 complete.

- **Recommended near-term:** **Chat export import (.txt / .json)** (#5) — high real-world victim value (since VYRA cannot read WhatsApp directly), low risk, pure client-side parsing with `IMPORTED_EXPORT` provenance.
- **Telegram outgoing-reply gap (#6):** Keep disclosed clearly as a platform limitation of read-only test bots; do **not** bypass Telegram privacy controls.
- **Explicitly deferred Future scope (`AGENTS.md`):** screenshot OCR (#4), face matching/likeness (#40), video analysis (#42), URL/file scanning (#88).

---

### Phase P-H — FINAL INTEGRATION PHASE: Browser Extension ↔ VYRA Web App
**Inventory items:** #1 (and completes #51)
**Dependencies:** P-A through P-F complete and verified.

1. Integrate the separately built Browser Extension with VYRA using authenticated local handoff (strict origin/token check, no `*` CORS, user-initiated capture only).
2. Map captured items cleanly with explicit provenance, run through the exact same `detection.worker.ts` (+ optional `mlInference.worker.ts`), PII masking, Protected View, and encrypted Evidence Vault chain.
3. Verify zero private content leaks to extension background logs, remote servers, or page titles.

**Exit criteria:** End-to-end capture from Browser Extension → protected Inbox → detection/ML → encrypted Case/Evidence export → `#verify` passes.

---

## Summary of Recommended Immediate Next Step

Start with **Phase P-A** (wire existing `computeBlobDHash()` into `App.tsx`, add Service Worker precaching for offline lazy chunks, and add `AuthScreen` unit tests) **in parallel with starting human recruitment for Phase P-B (M5-B blind review)**. That unlocks both real image reuse detection and reliable offline model caching before Phase P-C / P-D ML integration begins.
