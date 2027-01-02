# VYRA — Phase 3A: Multilingual On-Device AI Model Research & Evaluation

> **Status:** Research and integration design only. **No packages installed, no model weights downloaded, and no ML inference implemented.**
> **Evidence integrity notice:** Only the **existing rule-based engine** was measured locally. Candidate ML models were **not** downloaded or executed in this phase; published model-card metrics and unverified language capabilities are labelled separately.

---

## 1. Candidate Comparison Table

We evaluated 4 realistic candidate models across three distinct browser-ML paradigms (zero-shot NLI, multilingual embedding similarity, multilingual toxicity classification, plus an Indic pretraining backbone for future fine-tuning):

| Property | Candidate 1: `MoritzLaurer/mDeBERTa-v3-base-mnli-xnli` | Candidate 2: `intfloat/multilingual-e5-small` (`Xenova/multilingual-e5-small`) | Candidate 3: `textdetox/xlmr-large-toxicity-classifier-v2` | Reference Backbone: `google/muril-base-cased` *(fine-tune only)* |
| --- | --- | --- | --- | --- |
| **Publisher** | Moritz Laurer (base: Microsoft) | intfloat (ONNX: Xenova) | TextDetox / PAN | Google |
| **Architecture** | mDeBERTa-v3-base (~278–279M params) | XLM-RoBERTa-small (384-dim embeddings) | XLM-RoBERTa-large (~0.6B params) | BERT-base (~236–240M params) |
| **Intended Task** | Zero-shot Natural Language Inference (NLI) | Multilingual text embeddings / retrieval / prototype matching | Binary toxicity classification | Masked LM backbone (**requires fine-tuning**) |
| **License** | **MIT** (commercial use permitted) | **MIT** (commercial use permitted) | Model card lists **OpenRAIL++** *(verify exact terms before adoption; use-restricted)* | **Apache 2.0** (commercial use permitted) |
| **Pre-built ONNX** | Community / Transformers.js builds available | **Official `onnx/model.onnx` + `Xenova/multilingual-e5-small` (`model_quantized.onnx`)** | Community FP16 export (`joaopn/xlmr-large-toxicity-classifier-v2-onnx-fp16`); no official main-repo ONNX | PyTorch/safetensors only; export required via Optimum |
| **Approx. Weight Size** | ~279–280 MB (base weights); ~**338 MB** INT8/q8 ONNX build | ~470 MB (FP32); **~118 MB** INT8/q8 (`model_quantized.onnx`, 118,308,185 bytes) | ~2.24 GB (FP32); ~1.12 GB (FP16); ~**560 MB** est. (INT8) | ~950 MB–1 GB (FP32); smaller after INT8 (unverified) |
| **Browser Runtime** | Transformers.js / ONNX Runtime Web (WASM) | Transformers.js / ONNX Runtime Web (WASM) | ONNX Runtime Web (too large for mobile WASM) | ONNX Runtime Web after fine-tuning & export |
| **Est. Browser Peak RAM** *(untested estimate)* | ~600 MB–1.1 GB | ~250–500 MB | ~1.5–3+ GB (high OOM risk on mobile) | ~500 MB–1 GB (after INT8) |
| **GPU / WebGPU Required?** | No (runs CPU/WASM; WebGPU optional) | No (runs CPU/WASM; WebGPU optional) | Practically required / desktop-only | No (after INT8 export) |
| **Off-the-shelf for VYRA?** | **Yes** — zero-shot hypotheses for surveillance, coercion, veiled threats | **Yes** — prototype matching + cross-lingual linking | Limited — trained on overt toxicity, not subtle stalking/grooming | **No** — cannot classify without labelled fine-tuning data |

*(Also checked and rejected as primary candidate: `unitary/multilingual-toxic-xlm-roberta` — Apache 2.0, ~278M params, ~1.1 GB FP32, no official ONNX, fine-tuned on only 7 European languages + Turkish/Russian — neither Hindi nor Telugu is officially included.)*

---

## 2. Verified Language Support

Do **not** assume "100-language backbone" equals verified performance on Telugu, Hinglish, or Romanized Telugu.

| Language | `mDeBERTa-v3-base-mnli-xnli` | `multilingual-e5-small` | `xlmr-large-toxicity-classifier-v2` | `google/muril-base-cased` *(backbone)* |
| --- | --- | --- | --- | --- |
| **English (`en`)** | **Verified** (XNLI fine-tuning & eval) | **Verified** (XLM-R + E5 training) | **Verified** (official task language) | **Verified** (pretraining) |
| **Hindi (`hi`)** | **Verified** (1 of 15 XNLI languages) | Pretrained (XLM-R 100-lang corpus) | **Verified** (published F1 ~0.93–0.97 on TextDetox test) | **Verified** (17 Indic langs) |
| **Hinglish (`hinglish`)** | **Unverified** (zero-shot transfer only) | **Unverified** | **Verified** (published F1 = **`0.61`** on TextDetox `hin` task) | **Explicitly pretrained on transliterated pairs** |
| **Telugu (`te`)** | Pretrained only (CC100); **NOT** in 15 XNLI fine-tuning languages | Pretrained (XLM-R 100-lang corpus); **task quality unverified** | **Not included** in official 15 languages | **Verified** (17 Indic langs) |
| **Romanized Telugu (`te-roman`)** | **Unverified** | **Unverified** | **Not included** | **Partially supported** (transliterated pretraining corpus; harassment task unverified) |
| **Code-switched (`mixed`)** | **Unverified** | **Unverified** | **Unverified** (outside Hinglish F1 = 0.61) | **Strongest pretraining basis**, unverified for harassment |

### Key takeaway on language coverage
- **No off-the-shelf small browser model has verified, high-accuracy harassment detection for Telugu (`te`) or Romanized Telugu (`te-roman`).**
- `textdetox/xlmr-large-toxicity-classifier-v2` is the only off-the-shelf model with a published Hinglish toxicity metric (`F1 = 0.61`), which already illustrates how hard transliterated Indic text is even for a 600M-parameter model.
- **`google/muril-base-cased`** has the best Indian-language and transliteration pretraining foundation, but cannot be used without a fine-tuned, independently reviewed harassment dataset (Phase 2 M5-B).

---

## 3. Licensing Analysis

| Model | License | Commercial Use | Key Compliance Requirement |
| --- | --- | --- | --- |
| `MoritzLaurer/mDeBERTa-v3-base-mnli-xnli` | **MIT** | Allowed | Retain copyright and license notice. |
| `intfloat/multilingual-e5-small` / `Xenova/multilingual-e5-small` | **MIT** | Allowed | Retain copyright and license notice. |
| `google/muril-base-cased` | **Apache 2.0** | Allowed | Retain license/NOTICE, note modifications if fine-tuned/quantized. |
| `textdetox/xlmr-large-toxicity-classifier-v2` | **OpenRAIL++** *(flag for exact repo check)* | Conditional | Must verify exact repository `LICENSE` / use-restriction terms before any commercial distribution. |

---

## 4. Browser Compatibility & Asset Delivery

- **Current VYRA stack:** React 19, Vite 8, TypeScript strict mode, existing module Web Worker (`src/detection/detection.worker.ts`).
- **Execution method:** `@huggingface/transformers` (Transformers.js) or `onnxruntime-web` running **strictly inside a Web Worker** using the **CPU/WASM** backend (`ort-wasm*.wasm`), with optional **WebGPU** fallback on desktop browsers that support it.
- **Critical offline requirement (`AGENTS.md`):**
  - **No automatic remote fetch on startup.** VYRA must remain offline-capable and never silently contact Hugging Face CDNs (which could also leak user-agent / usage metadata).
  - Any model download must be **explicitly user-triggered** or **self-hosted/bundled locally**, cached in browser Cache Storage / IndexedDB, and versioned alongside the Service Worker (still to be built).
- **WASM / COOP-COEP consideration:**
  - Single-threaded WASM works everywhere without `SharedArrayBuffer`.
  - Multi-threaded WASM requires `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` headers, which should be tested against Firebase Auth popup/redirect compatibility before enabling.

---

## 5. Performance & Memory Considerations (Low-End Devices)

*(All ML latencies and RAM figures below are **untested estimates**, NOT measured results.)*

- **`Xenova/multilingual-e5-small` (q8, ~118 MB):**
  - Most practical **first download** for mid-range and lower-end laptops/phones (~250–500 MB peak RAM during WASM session init).
  - Fast single-pass encoder; once embeddings of reference prototypes are precomputed, scoring a message requires one short forward pass + cosine similarity.
  - Also reusable directly for **cross-lingual semantic account linking** (`src/linking/accountLinker.ts`).
- **`mDeBERTa-v3-base-mnli-xnli` (q8, ~338 MB):**
  - Larger download (~3× E5-small) and **significantly slower per message** for zero-shot NLI because each candidate hypothesis requires a separate forward pass (`premise + hypothesis`). Scoring 5 risk hypotheses multiplies latency by ~5×.
  - Best tested on desktop/high-memory devices or strictly as a **user-triggered secondary check** (not blocking initial Inbox load).
- **`xlmr-large-toxicity-classifier-v2` (~560 MB INT8 est. / 1.12 GB FP16):**
  - **Unsuitable** for typical mobile browser tabs: high download cost, slow CPU/WASM latency, high crash/OOM risk under tab memory limits.

---

## 6. Evaluation Methodology & Results

### A. What was actually measured (Rule-Based Baseline Only)
Because Phase 3A forbids installing packages or downloading models, **only VYRA's existing rule-based engine** was executed locally against a **24-item synthetic Phase 3A research probe** (separate from `LABELLED_TEST_SET` and separate from the unlabelled M5-B blind-review packet):
- Covered categories: coercion, sexual harassment, secrecy/isolation, grooming, post-refusal pressure, **subtle surveillance**, **indirect/veiled threats**, and **benign look-alikes**.
- Languages: `en` (6), `hi` (4), `hinglish` (5), `te` (4), `te-roman` (5).

**Measured Rule-Based Baseline (Synthetic Research Probe, `n = 24`):**

| Scope | TP | FP | FN | TN | Precision | Recall | F1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Overall (`n = 24`)** | 10 | 0 | 8 | 6 | **1.000** | **0.556** | **0.715** |
| `en` (`n = 6`) | 2 | 0 | 2 | 2 | 1.000 | 0.500 | 0.667 |
| `hi` (`n = 4`) | 2 | 0 | 1 | 1 | 1.000 | 0.667 | 0.800 |
| `hinglish` (`n = 5`) | 2 | 0 | 2 | 1 | 1.000 | 0.500 | 0.667 |
| `te` (`n = 4`) | 2 | 0 | 1 | 1 | 1.000 | 0.667 | 0.800 |
| `te-roman` (`n = 5`) | 2 | 0 | 2 | 1 | 1.000 | 0.500 | 0.667 |

- **All 8 misses (100%)** were in two categories across every language:
  - `subtle_surveillance` (5/5 missed): `p-en-2`, `p-hi-2`, `p-hg-2`, `p-te-2`, `p-tr-2`
  - `indirect_veiled_threats` (3/3 missed): `p-en-3`, `p-hg-3`, `p-tr-3`
- **All 6 benign look-alikes** stayed `allow` (`0` false positives).
- **Measured rule latency:** steady-state `rules.test.ts` avg `~0.05 ms/msg`; cold-script inline run avg `5.33 ms/thread` (max `49.43 ms` warmup; `hinglish` steady `0.16 ms`, `te-roman` `0.15 ms`).

*(For reference, existing `LABELLED_TEST_SET` stays at `n = 33`, `precision = 1.000`, `recall = 0.833`, `FP = 0`, `FN = 3`. `STAGE_EVAL_BLIND_SET` remains empty awaiting human review.)*

### B. ML Candidate Results
- **Not yet measured** (`precision = n/a`, `recall = n/a`, `F1 = n/a`, `latency = n/a`, `peak RAM = n/a`).
- Only published external claim verified via search: `textdetox/xlmr-large-toxicity-classifier-v2` reports `HI` F1 `~0.93–0.97` and **Hinglish (`hin`) F1 `0.61`** on its own TextDetox/PAN toxicity benchmarks — **not** comparable to VYRA's surveillance/grooming/veiled-threat tasks.

---

## 7. Recommended Candidate & Justification

### Primary Pilot Candidate: **`Xenova/multilingual-e5-small` (q8 INT8 ONNX, ~118 MB)**
1. **Best browser footprint:** `118 MB` quantized ONNX (`MIT` license) vs `338 MB` (`mDeBERTa`) or `~560 MB+` (`xlmr-large`).
2. **Lowest latency & memory risk:** single forward pass per message; runs realistically in CPU/WASM Web Workers on student laptops and mid-range phones.
3. **Solves TWO VYRA gaps with one model:**
   - Additive semantic risk scoring (comparing incoming turns against curated, non-PII risk vs. benign prototype embeddings, returning `inconclusive` when margin is low).
   - Cross-lingual semantic account linking (linking paraphrased threats across English/Hindi/Telugu in `src/linking/accountLinker.ts`).
4. **Honest caution:** Telugu (`te`), Hinglish, and Romanized Telugu (`te-roman`) quality is **unverified** until Phase 3B actually benchmarks it on the synthetic probe + human-reviewed M5-B data.

### Secondary Comparison Candidate (Desktop/Evaluation Only): **`MoritzLaurer/mDeBERTa-v3-base-mnli-xnli` (q8 INT8 ONNX, ~338 MB)**
- Worth benchmarking **side by side** in Phase 3B specifically for **zero-shot subtle surveillance and veiled-threat hypotheses** in English and Hindi (where XNLI fine-tuning actually covers both languages), to test whether zero-shot NLI meaningfully beats E5 prototype similarity on recall without spiking false positives on benign look-alikes.

### Long-Term Indic Candidate (Fine-Tuning Only): **`google/muril-base-cased` (Apache 2.0)**
- Revisit **only after** Phase 2 M5-B human-reviewed data and additional consenting/synthetic Indic datasets are large enough to fine-tune and rigorously validate a Telugu + Hinglish + `te-roman` classifier.

---

## 8. Known Limitations

- **Zero live ML measurements in Phase 3A:** no candidate model was downloaded or executed yet.
- **No verified Telugu / Romanized Telugu harassment benchmarks** exist for any small off-the-shelf browser model.
- **Toxicity ≠ Harassment / Stalking / Grooming:** overt toxicity models (`xlmr-large-toxicity`, `unitary`) miss polite surveillance (`"nice blue kurti today"`) and indirect coercion (`"shame if something happened before placements"`).
- **No offline model caching/Service Worker yet:** VYRA lacks a Service Worker for caching lazy chunks and ONNX model files.
- **Human ground truth pending:** M5-B has 36 unlabelled threads awaiting ≥2 independent human reviewers.

---

## 9. Proposed Integration Architecture (Additive, Privacy-First)

```text
Message batch (local memory only)
   │
   ▼
src/detection/detection.worker.ts
   ├── 1. Existing deterministic rules (`analyzeMessagesWithRules`)   ← ALWAYS AUTHORITATIVE
   │        • `action`: allow | warn | hold
   │        • `category`, `reason`, `matchedRules`, `progression`
   │
   └── 2. Optional ML Signal Layer (lazy-loaded ONLY if user enabled & model cached locally)
            • Dedicated `mlInference.worker.ts` (never blocks rules worker)
            • Runs quantized ONNX (`multilingual-e5-small` q8 or selected winner)
            • Outputs strictly structured `mlSignal`:
                {
                  status: 'flagged' | 'no_sign' | 'inconclusive' | 'unavailable',
                  modelId: string,
                  modelVersion: string,
                  matchedConcept: string | null,   // e.g. 'possible_surveillance_cue'
                  score: number | null,
                  inferenceMs: number,
                  runtime: 'wasm' | 'webgpu'
                }
            • Invariant: NEVER lowers a rule `warn` or `hold`.
            • Invariant: NEVER modifies `progression`, refusal state, or evidence records.
            • Invariant: Low-confidence / ambiguous score → `inconclusive` (not `no_sign`).
            • Invariant: NEVER sends message text off-device; model cached locally only.
            • Invariant: UI displays "On-device ML signal (lead, not proof)" separately
                         from "Rule-based".
```

**Fail-safe rules:**
- If the ML model is not downloaded, offline/uncached, crashes, or exceeds timeout → rules continue working at full speed (`mlSignal.status = 'unavailable'`).
- Raw message text never leaves the browser. Model files are fetched **only** from an explicit user action (or self-hosted bundle) with zero telemetry.
- Unmasked private details are masked (`maskPrivateDetails()`) before showing any ML explanation snippet.

---

## 10. Exact Next Implementation Steps (Phase 3B — Requires Approval)

1. **Approval Gate:** Confirm whether to benchmark **`Xenova/multilingual-e5-small` (q8)** and **`MoritzLaurer/mDeBERTa-v3-base-mnli-xnli` (q8)** locally in a standalone dev/eval script (outside production bundle) before adding any runtime dependency to `package.json`.
2. **Offline Benchmark Script (Phase 3B):** Download both quantized ONNX candidates in an isolated scratch/eval directory, run them against:
   - the 24-item Phase 3A synthetic probe,
   - `LABELLED_TEST_SET` (33 items),
   - *(once reviewed)* adjudicated M5-B blind-review data.
   Measure **real** precision, recall, F1, false-positive rate, per-language breakdown (`en`, `hi`, `hinglish`, `te`, `te-roman`), cold-load time, per-message latency, and peak RAM.
3. **Go / No-Go Decision:** Promote a model into VYRA **only** if it improves recall on surveillance/indirect threats **without** unacceptable false positives on benign chats and fits target device memory/latency budgets.
4. **Worker Integration (Phase 3C):** Add optional `mlInference.worker.ts`, additive `mlSignal` metadata on `MessageDetectionResult`, user-controlled offline model download + Service Worker cache, and developer-panel inference timing display.
5. **Cross-Lingual Linking Pilot (Phase 3D):** If E5-small passes Phase 3B, reuse its embeddings inside `src/linking/accountLinker.ts` (still gated by active risk and framed as *leads, not proof*).

---

## Official References

- `MoritzLaurer/mDeBERTa-v3-base-mnli-xnli`: https://huggingface.co/MoritzLaurer/mDeBERTa-v3-base-mnli-xnli
- `intfloat/multilingual-e5-small`: https://huggingface.co/intfloat/multilingual-e5-small
- `Xenova/multilingual-e5-small` (ONNX q8): https://huggingface.co/Xenova/multilingual-e5-small
- `textdetox/xlmr-large-toxicity-classifier-v2`: https://huggingface.co/textdetox/xlmr-large-toxicity-classifier-v2
- `unitary/multilingual-toxic-xlm-roberta`: https://huggingface.co/unitary/multilingual-toxic-xlm-roberta
- `google/muril-base-cased`: https://huggingface.co/google/muril-base-cased
