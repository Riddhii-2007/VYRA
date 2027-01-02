# VYRA — Master Feature Inventory
## Complete Original Vision vs. Actual Implementation (Read-Only Audit)

> **Audit date:** 2027-01-02 · **Scope:** Read-only ground-truth inventory across `AGENTS.md`, `VYRA_full_prompt.md`, `README.md`, `docs/evaluation/*`, `src/`, and `backend/`.
> **Zero source files, configs, packages, or Git state were modified.**
> *Note on status honesty:* A feature is marked **COMPLETE** only when implemented, tested, and usable end-to-end as originally intended. Helper functions, types, or isolated benchmarks do not count as complete features.

---

## Executive Summary Counts

| Status | Count | Share of 88 |
| --- | ---: | ---: |
| **COMPLETE** | **58** | 65.9% |
| **PARTIALLY IMPLEMENTED** | **10** | 11.4% |
| **IMPLEMENTED BUT UNVERIFIED** | **3** | 3.4% |
| **SIMULATED** | **2** | 2.3% |
| **NOT IMPLEMENTED** | **13** | 14.8% |
| **BLOCKED** | **2** | 2.3% |
| **Total original features & subfeatures identified** | **88** | **100.0%** |

*(Includes both core Stage 1–11 roadmap capabilities and items explicitly listed under `Future scope` in `AGENTS.md` / `VYRA_full_prompt.md` so no envisioned capability is silently dropped.)*

### Recent Completed Work Accounted For
- **Phase 1 (Intelligence Consistency & Reliability):** `sexual-te-roman` added to `THREAT_THEMES` (`themeRules.ts`), `ScreenErrorBoundary` with genuine lazy-import retry (`App.tsx`, `ScreenErrorBoundary.tsx`), and `computeBlobDHash()` moved into `imageSafety.worker.ts` (`perceptualHash.ts`). Verified at **37/37 files, 226/226 tests**.
- **Phase 2 (M5-B Human Blind Evaluation Preparation):** 36-thread / 62-message unlabelled synthetic blind-review packet, blank worksheet template, separate coverage manifest, protocol doc, and `humanEval.ts` metrics reporter (`38/38` files, `230/230` tests). **Actual human reviews remain pending** (`STAGE_EVAL_BLIND_SET` is empty).
- **Phase 3A (Multilingual Model Research):** Completed at `docs/evaluation/PHASE3A_MULTILINGUAL_MODEL_RESEARCH.md`.
- **Phase 3B (Isolated Offline Model Benchmark):** Completed at `docs/evaluation/PHASE3B_OFFLINE_BENCHMARK_REPORT.md` — **`Xenova/multilingual-e5-small` (INT8)** selected as cautious additive pilot (not yet integrated); **`MoritzLaurer/mDeBERTa-v3-base-mnli-xnli`** rejected (`FPR = 1.000`).
- **Browser Extension:** Built separately outside this repository; integration with VYRA web app is intentionally deferred to the final phase.

---

## Master Completion Matrix (Sections A–I)

### A. Input and Capture (9 items)

| # | Feature | Original requirement | Current implementation | Status | Missing work | Dependencies | Completion test |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | **Browser Extension capture & bridge** | Capture flagged/selected web messages *(listed as Future scope in `AGENTS.md`; built separately outside this repo)* | No extension code or messaging bridge exists inside this repository. | **BLOCKED** | Build authenticated local/message bridge between the existing external Browser Extension and VYRA web app (final phase). | External Browser Extension repo; consent/provenance contract | End-to-end capture from extension into Inbox with provenance & zero raw-data leak. |
| 2 | **Mock Messenger (Inbox demo)** | Editable fictional demo inbox with 3 escalating accounts & harmless chats (`Simulated environment`) | `src/data/demoData.ts`, `demoMessages.ts`, `src/screens/InboxScreen.tsx` with clear `"Simulated environment"` badge. | **COMPLETE** | None. | — | `App.test.tsx`, `demoData.test.ts`. |
| 3 | **Manual message import / checker** | Type or paste messages locally to check immediately on device | `InboxScreen.tsx` `"Check a new message"` composer (simulated threads only; live Telegram threads excluded in M4). | **COMPLETE** | None. | — | `App.test.tsx`, `telegramInbox.test.tsx`. |
| 4 | **Screenshot import & OCR text reading** | Extract text from user screenshots *(explicit Future scope in `AGENTS.md`)* | Not present. | **NOT IMPLEMENTED** | On-device OCR worker (e.g. Tesseract WASM) with privacy masking & user review before saving. | `imageSafety.ts`, OCR model evaluation | Upload synthetic screenshot -> redacted OCR preview -> explicit import. |
| 5 | **Chat export import (`.txt` / `.json`)** | Import exported chats (e.g. WhatsApp/Telegram) with `IMPORTED_EXPORT` provenance | Only `#verify` reads VYRA's own encrypted case pack JSON; no chat-export parser exists. | **NOT IMPLEMENTED** | Client-side parser mapping sender/timestamp/text -> `Message[]` with `IMPORTED_EXPORT` provenance & size caps. | `domain.ts`, `evidenceDb.ts` | Import synthetic WhatsApp `.txt` -> chronological threads + detection + encrypted save. |
| 6 | **Telegram Relay (local read-only)** | Stage 4 read-only local relay; `AGENTS.md` specifies test bot (`127.0.0.1:8002`) vs `VYRA_full_prompt.md` mentions Business bot | `backend/telegram_relay.py`, `src/services/telegramClient.ts`, `InboxScreen.tsx` — long polling, private-chat `/start` code, `Origin` + memory-only token, incoming text + image metadata only. | **PARTIALLY IMPLEMENTED** | Cannot observe outgoing user replies (so post-refusal & discomfort checks don't run automatically for Telegram); live connected Business bot not implemented. | Telegram platform constraints / clear user workflow (e.g. manual "I asked them to stop" toggle if approved) | Documented limitation + `telegramInbox.test.tsx` + live bot smoke test. |
| 7 | **Telegram image fetch (no auto-download)** | Never auto-download/auto-open; JPEG/PNG/WebP only | `backend/telegram_relay.py` `/telegram/media/{media_id}`, `src/components/AttachmentCard.tsx`. | **COMPLETE** | None (covered by default, explicit import button). | `imageSafety.ts` | `telegramInbox.test.tsx`, `encryptedMediaPersistence.test.tsx`. |
| 8 | **Input validation & normalization** | Unicode normalization, safe timestamps, magic-byte/dimension caps | `rules.ts` `normalizeText`, `progression.ts` `compareMessagesChronologically`, `imageSafety.ts`, `telegramClient.ts`. | **COMPLETE** | None. | — | `rules.test.ts`, `progression.test.ts`, `imageSafety.test.ts`. |
| 9 | **Provenance tracking** | Track source level (`SIMULATED_CAPTURE`, `IMPORTED_EXPORT`, `USER_SUBMITTED`) & plain labels | `domain.ts`, `evidenceDb.ts`, `EvidenceScreen.tsx`, `MultiCaseIntegration.test.tsx`. | **COMPLETE** | None. | — | `MultiCaseIntegration.test.tsx`. |

### B. Intelligence and Detection (14 items)

| # | Feature | Original requirement | Current implementation | Status | Missing work | Dependencies | Completion test |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 10 | **Multilingual threat detection** | Detect threats across EN, HI, Hinglish, TE, TE-Roman, mixed | `src/detection/rules.ts` (`THREAT_RULES`), updated in Batch 1 (P1 Telugu FP fix, P3 `te-roman`, P4 `be outside`). | **COMPLETE** | Note: indirect/veiled threats tracked separately in #16. | — | `rules.test.ts` (`13/13`). |
| 11 | **Grooming / sweet-talk-to-probing** | Detect friendly chat escalating to probing (`inline`, `sequence`, `standalone`) | `src/detection/rules.ts` (`SWEET_TALK_*`, `hasProbingCue`, Batch 1 sequence-only secrecy). | **COMPLETE** | Subtle non-keyword grooming remains a known rule limitation. | — | `rules.test.ts`, `earlyWarning.test.ts`. |
| 12 | **Sexual harassment detection** | Detect unwanted sexual requests across EN/HI/Hinglish/TE/TE-Roman | `rules.ts` (`SEXUAL_HARASSMENT_RULES`, incl. `sexual-te-roman`) + `themeRules.ts` (Phase 1). | **COMPLETE** | None. | — | `rules.test.ts`, `accountLinker.test.ts`. |
| 13 | **Coercion & blackmail detection** | Detect leak/viral/image-sharing coercion across languages | `rules.ts` (`COERCION_RULES`, incl. Telugu context-qualified disclosure & `everyone will know`). | **COMPLETE** | None. | — | `rules.test.ts`. |
| 14 | **Personal information probing** | Flag requests for phone/address/location without suppressing explicit personal targets | `rules.ts` (`PERSONAL_INFO_RULES`, `PERSONAL_INFO_OVERRIDE_CUE` from Batch 1 P2). | **COMPLETE** | None. | — | `rules.test.ts`. |
| 15 | **Subtle surveillance & monitoring** | Detect stalking/whereabouts monitoring without obvious threat keywords | Confirmed **0/5 missed** by rules in Phase 3B benchmark; E5-small caught 5/5 in isolated scratch test but is **not integrated**. | **NOT IMPLEMENTED** | Integrate optional E5-small additive worker (Phase 3C) with benign-context guards & `inconclusive` band. | Phase 3C ONNX worker, Service Worker cache | Pass held-out surveillance tests + benign look-alikes + M5-B human eval. |
| 16 | **Indirect & veiled threats** | Detect threats phrased without explicit harm verbs | Confirmed **0/5 missed** by rules in Phase 3B benchmark; E5-small caught 5/5 in scratch test, **not integrated**. | **NOT IMPLEMENTED** | Same additive ML pilot (Phase 3C) + careful threshold/inconclusive calibration. | Phase 3C ONNX worker, M5-B data | Pass veiled-threat + benign look-alike evaluation. |
| 17 | **Secrecy & isolation pressure** | Detect alone/private-room/silencing cues with multilingual benign guards | `progression.ts` (`SECRECY_CUE`, `ISOLATION_CUE`, `PRIVATE_ROOM_CUE`, H1/M1/M2 guards), `rules.ts`. | **COMPLETE** | None. | — | `progression.test.ts` (`62/62`), `rules.test.ts`. |
| 18 | **Refusal & post-refusal pressure** | Detect clear refusals, polite closings, and continued pressure/contact | `rules.ts` (`REFUSAL_PATTERNS`, `PRESSURE_AFTER_REFUSAL_PATTERNS`, `isPureClosingAfterRefusal`, Batch 1 P3/P4). | **COMPLETE** | Incoming-only Telegram limitation disclosed in UI/README (tracked under #6). | — | `rules.test.ts`, `earlyWarning.test.ts`. |
| 19 | **Five-stage temporal progression engine** | Multi-turn shadow progression with expiry, evidence refs & Stage 1–5 tracking | `src/detection/progression.ts` (H1–H3, M1–M3, L1–L3 verified & tested). **Not yet displayed in UI**, and M5-B human evaluation pending. | **PARTIALLY IMPLEMENTED** | Decide whether/how to surface progression summaries in Case/Inbox UI (respecting UI lock) + complete M5-B human validation. | M5-B human labels; UI approval if surfaced | UI + end-to-end tests against adjudicated M5-B dataset. |
| 20 | **Early warning comparison** | Compare single-message vs conversation build-up using real outputs | `src/detection/earlyWarning.ts` (P6 sorting fix), `InboxScreen.tsx`, `DemoScreen.tsx`. | **COMPLETE** | Honest note: Rohan chat warns on Message 1 in both checks (`incomingMessagesEarlier: 0`). | — | `earlyWarning.test.ts` (`9/9`). |
| 21 | **On-device ML intelligence (Stage 3 Step 2)** | Small multilingual ONNX model in Web Worker alongside rules | Phase 3A research + Phase 3B isolated benchmark done (`Xenova/multilingual-e5-small` INT8 chosen; `mDeBERTa` rejected). **Zero ML code/deps in VYRA app.** | **NOT IMPLEMENTED** | Implement optional user-downloaded `mlInference.worker.ts`, IndexedDB/Cache Storage persistence, additive `mlSignal`, and `inconclusive` band. | User approval for `@huggingface/transformers` / `onnxruntime-web`; Service Worker | Browser WASM latency/RAM test + M5-B benchmark + offline reload test. |
| 22 | **M5-B independent human blind eval** | Independent ≥2-reviewer blind evaluation across 6 languages & 10 categories | 36-thread / 62-message unlabelled packet, worksheet, protocol, `stageEvalImport.ts`, `humanEval.ts` complete. **`STAGE_EVAL_BLIND_SET` empty (`reviewerCount: 0`).** | **PARTIALLY IMPLEMENTED** | Recruit ≥2 independent human reviewers, collect & adjudicate labels, populate `STAGE_EVAL_BLIND_SET`, run `evaluateHumanBlindReview()`. | Human reviewers | `reviewerCount >= 2` validated via `importBlindReviewBundle()`. |
| 23 | **Optional AI Case Review (`#ai-review`, Stage 9)** | Consented redacted OpenRouter proxy enforcing ZDR, no images, quote verification | `AiReviewScreen.tsx`, `aiReviewClient.ts`, `claimVerifier.ts`, `redactor.ts`, `backend/ai_review.py`, `backend/check_zdr.py` all implemented & unit-tested. | **IMPLEMENTED BUT UNVERIFIED** | Run live `check_zdr.py` + end-to-end test against a real ZDR OpenRouter model using user's `OPENROUTER_API_KEY`. | User OpenRouter API key & local port `8001` startup | Live ZDR response verified through UI with hallucinated quote dropped. |

### C. Account Linking and Attack Intelligence (9 items)

| # | Feature | Original requirement | Current implementation | Status | Missing work | Dependencies | Completion test |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 24 | **Account Linker core engine** | On-device explainable account-link leads | `src/linking/accountLinker.ts` (`computeAccountLinks`). | **COMPLETE** | None. | — | `accountLinker.test.ts` (`6/6`). |
| 25 | **Text similarity (exact & fuzzy)** | Shared wording & paraphrased similarity across accounts | `accountLinker.ts` n-grams + `textSimilarity.ts` (concept-folded Dice, PII stripped). | **COMPLETE** | None. | — | `textSimilarity.test.ts`, `accountLinker.test.ts`. |
| 26 | **Image similarity (perceptual `dHash`)** | Match shared/near-identical images via perceptual hashing | `perceptualHash.ts` (now worker-backed via `imageSafety.worker.ts` in Phase 1) + `accountLinker.ts` accepts `realImageHashes`, **but `App.tsx` does not compute or pass `realImageHashes` yet**. | **PARTIALLY IMPLEMENTED** | Call `computeBlobDHash()` on user-attached/imported images, persist hashes encrypted, pass into `computeAccountLinks()`. | `App.tsx`, `evidenceDb.ts` | Two attached resized copies link via `shared_image_hash` in Inbox/Case/Graph. |
| 27 | **Shared threat themes** | Group accounts matching same active harassment theme | `src/linking/themeRules.ts` (incl. `sexual-te-roman` from Phase 1). | **COMPLETE** | None. | — | `accountLinker.test.ts`. |
| 28 | **Timing correlation** | Message bursts amplify wording/image links; never standalone | `accountLinker.ts` (`findTimingBurst`). | **COMPLETE** | None. | — | `accountLinker.test.ts`, `convergentTargeting.test.ts`. |
| 29 | **Cross-language semantic linking** | Link paraphrased threats across languages (e.g. EN ↔ HI ↔ TE) | Phase 3B verified E5-small achieves 100% rank separation (`0.844–0.909` vs `0.805–0.817`), **not integrated into `accountLinker.ts`**. | **NOT IMPLEMENTED** | Reuse cached E5-small embeddings inside `accountLinker.ts` with high threshold + active-risk gating + non-proof label. | Phase 3C E5-small runtime | Cross-language threat pairs link; unrelated benign pairs stay unlinked. |
| 30 | **Attack Graph (`#graph`, Stage 8 Scene 1)** | 3D spatial graph + reasons + accessible list view | `graphModel.ts`, `AttackGraphScreen.tsx`, `AttackGraph3D.tsx` (`three@0.128.0`, progressive reveal, Replay, List view default on phones). | **COMPLETE** | None. | — | `graphModel.test.ts`, `App.test.tsx`. |
| 31 | **Explainable relationship reasons** | Every link shows concrete evidence & strength (`Leads only, not proof`) | `accountLinker.ts`, `InboxScreen.tsx`, `CaseScreen.tsx`, `AttackGraphScreen.tsx`. | **COMPLETE** | None. | — | `App.test.tsx`, `MultiCaseIntegration.test.tsx`. |
| 32 | **False-link prevention** | Active-risk gate, unflagged image cap, live/sim isolation, PII stripping | `accountLinker.ts` verified on harmless look-alike suites. | **COMPLETE** | None. | — | `accountLinker.test.ts`, `convergentTargeting.test.ts`. |

### D. Image and Media Protection (10 items)

| # | Feature | Original requirement | Current implementation | Status | Missing work | Dependencies | Completion test |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 33 | **Image validation (magic bytes & caps)** | JPEG/PNG/WebP byte signatures, 5 MiB & dimension/40 MP limits | `src/utils/imageSafety.ts`. | **COMPLETE** | None. | — | `imageSafety.test.ts` (`10/10`). |
| 34 | **Image safety policies** | No auto-download/auto-open; never label `"safe"` / `"virus-free"` | `AttachmentCard.tsx`, `imageSafety.ts`, `telegramInbox.test.tsx`. | **COMPLETE** | None. | — | `AttachmentCard.test.tsx`, `telegramInbox.test.tsx`. |
| 35 | **Safe previews & worker re-encoding** | Decode inside Web Worker and render re-encoded copy only | `imageSafety.worker.ts`, `imageSafety.ts`, `AttachmentCard.tsx`. | **COMPLETE** | Note: unit tests use fake worker in jsdom; real browser `OffscreenCanvas` smoke check recommended. | — | `imageSafety.test.ts`, `telegramInbox.test.tsx`. |
| 36 | **Image fingerprinting (SHA-256 + `dHash`)** | Hash real attached bytes separately; keep placeholders unhashed | SHA-256 wired end-to-end in `EvidenceScreen.tsx` / `App.tsx`; `computeBlobDHash()` worker complete & tested **but not wired to UI callsites**. | **PARTIALLY IMPLEMENTED** | Wire `computeBlobDHash()` into real media attach & Telegram image import paths and persist encrypted. | `App.tsx`, `evidenceDb.ts` | Attach PNG -> both SHA-256 and 16-hex `dHash` stored encrypted & verified. |
| 37 | **Image reuse detection in UI** | Detect shared/re-encoded images across accounts in live workflows | Demo uses unhashed simulated placeholder (`media-reused-01`); `realImageHashes` not yet fed from `App.tsx`. | **SIMULATED** | Same wiring as #26/#36 so live attached images participate automatically. | #26, #36 | Upload resized copy to 2 threads -> link surfaced with real `dHash` distance. |
| 38 | **Manipulated image check (Stage 6 ONNX)** | On-device classifier returning `Likely manipulated` / `No sign found` / `Inconclusive` | `MediaItem.manipulationResult` is strictly typed `null`; `DemoScreen` shows `"Held image (Simulated)"` (*"Nothing is analysing the image"*). | **SIMULATED** | Research/benchmark vision ONNX options (licence, size, unseen generators), implement dedicated worker, update `MediaItem` type & UI disclosure. | User model-choice approval (`AGENTS.md`), Web Worker | Unseen-generator eval + `Likely manipulated`/`No sign found`/`Inconclusive` UI states. |
| 39 | **Deepfake detection** | On-device synthetic/deepfake face/image screening | None exists. | **NOT IMPLEMENTED** | Covered alongside Stage 6 manipulated image classifier research & unseen-generator evaluation. | Stage 6 model selection | Benchmark on consenting/synthetic non-real faces; report misses honestly. |
| 40 | **Likeness misuse / face matching** | Match victim face across images *(explicit Future scope in `AGENTS.md`)* | None exists. | **NOT IMPLEMENTED** | Future scope only (do not build before core Stage 1–11). | Privacy review, consent & on-device face model | N/A (future scope). |
| 41 | **Encrypted media persistence** | Store encrypted imported images in IndexedDB & verify SHA-256 on open | `evidenceDb.ts` (`db.mediaBlobs`), `App.tsx`, `EvidenceScreen.tsx`. | **COMPLETE** | None. | — | `encryptedMediaPersistence.test.tsx`. |
| 42 | **Video support** | Video safety & analysis *(explicit Future scope in `AGENTS.md`)* | None exists. | **NOT IMPLEMENTED** | Future scope only. | Frame decoder, storage limits | N/A (future scope). |

### E. Protection Layer (9 items)

| # | Feature | Original requirement | Current implementation | Status | Missing work | Dependencies | Completion test |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 43 | **Warn triage state** | Non-colour-only clear warning label & reason | `rules.ts`, `InboxScreen.tsx`, `CaseScreen.tsx`, `EvidenceScreen.tsx`. | **COMPLETE** | None. | — | `App.test.tsx`, `rules.test.ts`. |
| 44 | **Reversible Hold (local only)** | Hold high-risk messages in VYRA without deleting or altering Telegram | `rules.ts`, `App.tsx`, `ProtectedMessageGate.tsx` (explicit Telegram disclosure). | **COMPLETE** | None. | — | `App.test.tsx`, `telegramInbox.test.tsx`. |
| 45 | **Protected View** | Cover held text; one confirmation (`"Keep hidden"` default, `"Show message"`) | `src/components/ProtectedMessageGate.tsx`, `InboxScreen.tsx`, `CaseScreen.tsx`, `EvidenceScreen.tsx`, `AttackGraphScreen.tsx`. | **COMPLETE** | None. | — | `App.test.tsx`. |
| 46 | **Safe rendering** | Untrusted message text escaped; untrusted images re-encoded | React JSX escaping + `imageSafety.worker.ts` re-encoding + no raw HTML injection. | **COMPLETE** | None. | — | `imageSafety.test.ts`, `App.test.tsx`. |
| 47 | **PII masking (8 kinds, 10s, masked copy)** | Mask Aadhaar, PAN, bank/IFSC, card, UPI, OTP, phone, address; tap reveal; 10s re-mask; masked copy | `src/detection/privateDetails.ts`, `src/components/MaskedMessageText.tsx`. | **COMPLETE** | None. | — | `privateDetails.test.tsx`. |
| 48 | **Quick hide button** | Floating bottom-left button; switches to neutral `"Notes"` screen & title; locks vault | `App.tsx`, `App.test.tsx`, `MultiCaseIntegration.test.tsx`. | **COMPLETE** | None. | — | `App.test.tsx`. |
| 49 | **Inactivity auto-lock** | 3-min inactivity + sleep/visibility wake lock; re-hides released/revealed items | `App.tsx`, `App.test.tsx`, `encryptedMediaPersistence.test.tsx`. | **COMPLETE** | None. | — | `App.test.tsx`. |
| 50 | **User-controlled release** | User chooses to release/re-hide held items; auto-re-hides on lock | `App.tsx`, `ProtectedMessageGate.tsx`. | **COMPLETE** | None. | — | `App.test.tsx`. |
| 51 | **Protection across every input channel** | Same detection, masking & Hold across all supported capture channels | Works on Demo, Manual Checker, and Telegram incoming messages; **missing** outgoing refusal visibility on Telegram, **missing** Extension bridge, and **no** screenshot/chat-export inputs. | **PARTIALLY IMPLEMENTED** | Close #1 (Extension), #4/#5 (optional export/OCR), and Telegram outgoing-reply workflow limitation (#6). | #1, #5, #6 | Identical protection test across every active input source. |

### F. Evidence and Integrity (10 items)

| # | Feature | Original requirement | Current implementation | Status | Missing work | Dependencies | Completion test |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 52 | **Encrypted Evidence Vault** | Dexie/IndexedDB, AES-GCM-256, `PBKDF2-SHA256` 600k iterations, random IV/salt | `src/crypto/vault.ts`, `src/storage/evidenceDb.ts`. | **COMPLETE** | None. | — | `evidenceDb.integration.test.tsx`. |
| 53 | **Atomic queued writes & integrity lock** | Single-transaction saves; block writes/exports after failed integrity check | `src/crypto/writeQueue.ts`, `evidenceDb.ts`, `App.tsx`. | **COMPLETE** | None. | — | `writeQueue.test.ts`, `evidenceDb.integration.test.tsx`. |
| 54 | **Append-only SHA-256 hash chain** | Permanent IDs; removals append entries; canonical JSON hashing | `src/crypto/chain.ts`, `src/crypto/canonical.ts`. | **COMPLETE** | None. | — | `chain.test.ts` (`8/8`). |
| 55 | **Non-extractable ECDSA P-256 signing** | `extractable: false` device key signing record count + latest hash | `src/crypto/signing.ts`, `src/crypto/signedSummary.ts`. | **COMPLETE** | None. | — | `signing.test.ts`, `signedSummary.test.ts`. |
| 56 | **Integrity verification** | Detect altered, deleted (first/mid/last), reordered, wrong-key re-signed | `src/crypto/chain.ts`, `src/crypto/package.ts`, `DemoScreen.tsx`. | **COMPLETE** | None. | — | `chain.test.ts`, `signing.test.ts`, `DemoScreen.test.tsx`. |
| 57 | **Evidence provenance (`claimedAt` vs `importedAt`)** | Separate claimed vs imported times + provenance label | `EvidenceScreen.tsx`, `domain.ts`, `evidenceDb.ts`. | **COMPLETE** | None. | — | `App.test.tsx`, `MultiCaseIntegration.test.tsx`. |
| 58 | **Evidence aggregation** | Aggregate message/media records across cases accurately | `evidenceDb.ts`, `App.tsx`, `EvidenceScreen.tsx`. | **COMPLETE** | None. | — | `MultiCaseIntegration.test.tsx`. |
| 59 | **Encrypted evidence pack export** | Encrypted by default with separate export passphrase + PII warning | `src/crypto/package.ts`, `EvidenceScreen.tsx`, `App.tsx`. | **COMPLETE** | None. | — | `evidenceDb.integration.test.tsx`, `DemoScreen.test.tsx`. |
| 60 | **Independent verifier (`#verify`)** | Expected signer fingerprint (never auto-filled), no editable server key, offline check | `src/screens/VerifierScreen.tsx`, `src/crypto/package.ts`. | **COMPLETE** | None. | — | `App.test.tsx`, `DemoScreen.test.tsx`. |
| 61 | **Timestamping service & receipt** | FastAPI `/timestamp` + `/verify` (`extra="forbid"`, hash-only, CORS) + offline retry | `backend/main.py`, `backend/test_main.py`, `src/services/timestampClient.ts`, `receiptRules.ts`. | **IMPLEMENTED BUT UNVERIFIED** | Verify deployed/live FastAPI timestamp service with real server public key configured in app env & offline→online retry roundtrip. | Hosting / local keypair setup | Live `POST /timestamp` (hash-only network trace) + `#verify` receipt pass. |

### G. Case Management and Response (8 items)

| # | Feature | Original requirement | Current implementation | Status | Missing work | Dependencies | Completion test |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 62 | **Incident / Case creation** | Create isolated new case from lead or empty draft | `CaseScreen.tsx`, `InboxScreen.tsx`, `App.tsx`. | **COMPLETE** | None. | — | `MultiCaseIntegration.test.tsx`, `InboxLeads.test.tsx`. |
| 63 | **Multi-case switching & isolation** | Zero cross-case leakage of messages, notes, or media | `evidenceDb.ts`, `App.tsx`, `CaseScreen.tsx`. | **COMPLETE** | None. | — | `multiCasePersistence.test.ts`, `MultiCaseIntegration.test.tsx`. |
| 64 | **Incident timeline** | Desktop swimlane + mobile vertical chronological timeline | `CaseScreen.tsx`, `src/utils/timeline.ts`. | **COMPLETE** | None. | — | `timeline.test.ts` (`5/5`). |
| 65 | **Evidence association** | Link messages, media blobs, and append-only removals to exact `incidentId` | `evidenceDb.ts`, `App.tsx`, `EvidenceScreen.tsx`. | **COMPLETE** | None. | — | `MultiCaseIntegration.test.tsx`, `encryptedMediaPersistence.test.tsx`. |
| 66 | **Complaint helper & `"What now?"` card** | Calm card showing `1930`, Emergency `112`, `cybercrime.gov.in` | `src/screens/ComplaintScreen.tsx`. | **COMPLETE** | None. | — | `App.test.tsx`. |
| 67 | **IT Rules 2-hour response legal claim** | Verify official wording & applicability before displaying for morphed/sexual/impersonating images | Intentionally omitted (`App.test.tsx:499` verifies no unverified `two-hour` claim appears). | **BLOCKED** | Obtain verified official legal citation/wording and scope strictly to applicable image categories. | Official legal review | Copy review + regression test verifying non-applicable chats omit it. |
| 68 | **Complaint pack generation** | Summary, timeline, user-controlled redaction, platform & cybercrime drafts | `src/utils/complaintPack.ts`, `ComplaintScreen.tsx`. | **COMPLETE** | None. | — | `complaintPack.test.ts` (`4/4`), `App.test.tsx`. |
| 69 | **Victim-controlled sharing / masked copy** | User reviews & sends herself; VYRA submits nothing | `ComplaintScreen.tsx` (in-memory edits, masked copy preview, scrub on lock). | **COMPLETE** | None. | — | `App.test.tsx`. |

### H. Additional Intelligence and User Control (7 items)

| # | Feature | Original requirement | Current implementation | Status | Missing work | Dependencies | Completion test |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 70 | **Approved Patterns (Stage 10)** | Turn user-approved review patterns into local Warn-only rules | None exists. | **NOT IMPLEMENTED** | Build encrypted rule store, safe pattern editor/approval UI, Warn-only evaluation hook (never Hold, never lowers warnings). | `evidenceDb.ts`, `detection.worker.ts`, UI approval | Approved pattern warns on match, never holds, never alters evidence, persists encrypted. |
| 71 | **User feedback loop** | Reject AI claims, dismiss leads, flag missed/false-positive detections | AI claim rejection (`AiReviewScreen.tsx`) and lead dismissal (`InboxScreen.tsx`) exist; **no** persistent detection false-positive/miss feedback capture. | **PARTIALLY IMPLEMENTED** | Optionally link user feedback cleanly into Stage 10 Approved Patterns or local team-eval export (zero auto-upload). | #70 | Feedback persists encrypted / exports masked. |
| 72 | **User-approved rules persistence** | Store approved Warn-only patterns encrypted inside vault | None exists. | **NOT IMPLEMENTED** | Add encrypted `approvedPatterns` slice in `evidenceDb.ts` (never raw PII in logs). | #70, `evidenceDb.ts` | Survives refresh & auto-lock; wiped only on vault reset. |
| 73 | **AI explanations with quote verification** | Cite `messageId` + verbatim quote against exact sent redacted text; drop mismatches | `src/ai/claimVerifier.ts`, `AiReviewScreen.tsx`. | **COMPLETE** | Live OpenRouter response verified under #23. | — | `aiReview.test.ts` (`4/4`), `App.test.tsx`. |
| 74 | **Privacy controls** | Zero telemetry/analytics, no message text in title/notifications, local-only defaults | Enforced across `src/`, `App.tsx`, `privateDetails.ts`, `AGENTS.md`. | **COMPLETE** | None. | — | `App.test.tsx`, `privateDetails.test.tsx`. |
| 75 | **Consent management** | Explicit consent checkbox cleared on every preview change, send, or lock | `AiReviewScreen.tsx`. | **COMPLETE** | None. | — | `App.test.tsx`. |
| 76 | **Data deletion & retention controls** | Vault reset, demo reset, clear user control over retained data | `resetLocalVault()` (vault reset), `Reset demo data` (`DemoScreen`), append-only message removal (`CaseScreen`). **No** UI to delete/archive individual cases cleanly or manage retention policies. | **PARTIALLY IMPLEMENTED** | Add explicit case archive/delete-from-view confirmation + clarify encrypted chain retention semantics. | `evidenceDb.ts`, `CaseScreen.tsx` | Archive/reset confirmation tests preserving chain honesty. |

### I. Application Experience and Platform (12 items)

| # | Feature | Original requirement | Current implementation | Status | Missing work | Dependencies | Completion test |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 77 | **Locked 3D Intro & Theme Toggle** | Reuse `design/VYRA_3D_intro_v4.html` verbatim with `Skip to inbox`, `#sw`/`#fly` | `IntroScreen.tsx`, `HeroLogo3D.tsx`, `IntroStoryStage.tsx`, `FlyingPlaneController.tsx`. | **COMPLETE** | None. | — | `App.test.tsx`. |
| 78 | **Protected Inbox** | Compact two-column desktop, mobile back button, filters, 3D slabs | `src/screens/InboxScreen.tsx`. | **COMPLETE** | None. | — | `App.test.tsx`, `InboxLeads.test.tsx`. |
| 79 | **Evidence Screen** | Responsive ledger, drawer, vault controls, fingerprint copy, provenance | `src/screens/EvidenceScreen.tsx`. | **COMPLETE** | None. | — | `App.test.tsx`, `MultiCaseIntegration.test.tsx`. |
| 80 | **3D Evidence Chain scene (Stage 8 Scene 2)** | Solid sequential blocks that visibly break at first altered record + 2D alternative | Listed as *"Not yet implemented"* in `README.md`; zero `EvidenceChain3D` component in `src/`. | **NOT IMPLEMENTED** | Build lazy-loaded `three@0.128.0` `EvidenceChain3D` + accessible 2D alternative wired to `verifyEvidenceChain()` / `DemoScreen` tamper copy. | `chain.ts`, `EvidenceScreen.tsx` / `DemoScreen.tsx`, UI approval | Block visibly breaks at altered index; 2D fallback works without WebGL. |
| 81 | **Case Screen** | Spacious timeline, isolated cases, encrypted notes, launch links/complaint/graph/AI | `src/screens/CaseScreen.tsx`. | **COMPLETE** | None. | — | `App.test.tsx`, `MultiCaseIntegration.test.tsx`. |
| 82 | **Demo Walkthrough (`#demo`, Stage 11)** | Fixed 5-step demo + reset button + no sign-in required | `src/screens/DemoScreen.tsx`. | **COMPLETE** | Step 3 remains simulated until #38 lands. | — | `DemoScreen.test.tsx` (`3/3`). |
| 83 | **Developer timing panel** | Record & show per-message / batch inference timing | `InboxScreen.tsx` (lines 1209, 1223, 1351), `CaseScreen.tsx`, `EvidenceScreen.tsx`. | **COMPLETE** | Add ML worker latency rows when Phase 3C lands. | — | `rules.test.ts`, `App.test.tsx`. |
| 84 | **Authentication (Firebase)** | Email/Password & Google Sign-In protecting non-public screens | `src/auth/AuthScreen.tsx`, `firebase.ts`, `ProfileMenu.tsx`. | **IMPLEMENTED BUT UNVERIFIED** | Add focused unit tests mounting `AuthScreen` + verify live Firebase auth config & offline grace handling. | Firebase project config | AuthScreen tests + sign-in/out smoke test. |
| 85 | **Accessibility & 360px responsiveness** | Keyboard access, `prefers-reduced-motion`, non-colour-only cues, 360px mobile | `skip-link`, `role="alert"`, `List view` default on phones, `prefers-reduced-motion` CSS implemented; **no full automated Axe / real-device 360px audit yet**. | **PARTIALLY IMPLEMENTED** | Run Stage 11 validation pass across `360px` viewport, keyboard-only navigation, reduced motion, and contrast/ARIA checks. | Browser / DevTools | Stage 11 validation checklist passed. |
| 86 | **Offline operation (cold-start + lazy chunks)** | Full offline operation including fresh reload & secondary screens | Core rules/vault/demo work offline once loaded, **but no Service Worker / PWA precache exists** (uncached lazy screen chunks fail on cold offline nav; `ScreenErrorBoundary` shows retry). | **PARTIALLY IMPLEMENTED** | Add versioned Service Worker precaching app shell, lazy chunks, fonts, and (later) opted-in ONNX model assets. | Vite PWA / SW plugin approval | Fresh preview → DevTools Offline → navigate every screen & reload successfully. |
| 87 | **Lazy-loading & error recovery** | Code-split secondary screens with calm fallback & real retry | Phase 1: `React.lazy` (`-91.14 kB` main bundle) + `ScreenErrorBoundary.tsx` with genuine lazy-wrapper reset. | **COMPLETE** | None. | — | `ScreenErrorBoundary.test.tsx`, `App.test.tsx`. |
| 88 | **URL & file scanning** | Scan suspicious URLs/files *(explicit Future scope in `AGENTS.md`)* | None exists. | **NOT IMPLEMENTED** | Future scope only. | Threat-intel design | N/A (future scope). |

---

## Five Highest-Priority Remaining Capabilities (Core Product Completion)

1. **On-device ML intelligence (`Xenova/multilingual-e5-small` INT8 worker, Phase 3C — items #15, #16, #21, #29):** Closes the confirmed **100% miss rate** on subtle surveillance and indirect/veiled threats across all 5 languages while simultaneously unlocking cross-lingual semantic account linking — all on-device.
2. **Real Stage 6 Manipulated Image Check (items #38, #39):** Replaces `manipulationResult: null` / `"Held image (Simulated)"` with an evaluated on-device ONNX classifier (`Likely manipulated` / `No sign found` / `Inconclusive`) tested on unseen generators.
3. **Wire real `dHash` image reuse detection into the app UI (items #26, #36, #37):** Connects the already-built, worker-backed `computeBlobDHash()` helper into `App.tsx` attach/import paths so cross-account image matching works on real user-selected bytes instead of simulated placeholders.
4. **Offline Service Worker precache & Stage 11 real-browser validation (items #85, #86, #61, #23):** Ensures uncached lazy screen chunks and future ONNX models work reliably offline on cold reload, alongside completing live verification for timestamping (`/timestamp`) and consented `#ai-review` (ZDR).
5. **Stage 8 3D Evidence Chain scene + Stage 10 Approved Patterns (items #80, #70, #72) + M5-B Human Blind Review (#22):** Completes the remaining original Stage 1–11 roadmap capabilities and replaces synthetic-only evaluation with independent human-reviewed ground truth.

*(Browser Extension-to-web-app integration [#1] is intentionally held as the **final integration phase**, per project direction.)*
