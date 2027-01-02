# VYRA — Phase 3B: Isolated Offline Multilingual Model Benchmark Report

> **Scope & Isolation Notice:** All downloads, packages, and inference ran inside an **isolated scratch workspace** (`C:\Users\riddh\.gemini\antigravity\brain\fc4a61fd-29b8-49dd-97e3-4b172308a78b\scratch\phase3b-eval`).
> **Zero changes** were made to VYRA's `src/`, `package.json`, `package-lock.json`, `detection.worker.ts`, progression/enforcement logic, Evidence Vault, Browser Extension, or backend.
> All inference ran **locally** — zero evaluation messages were sent to external APIs.

---

## 1. Pre-Download Verification: Exact Revisions, Provenance, Files & Licences

| Property | `Xenova/multilingual-e5-small` (INT8) | `MoritzLaurer/mDeBERTa-v3-base-mnli-xnli` (INT8) |
| --- | --- | --- |
| **Repo & Pinned Revision** | `Xenova/multilingual-e5-small` @ `761b726dd34fb83930e26aab4e9ac3899aa1fa78` | `MoritzLaurer/mDeBERTa-v3-base-mnli-xnli` @ `8adb042d524ecd5c26d3e3ba0e3fbcf7e2d0864c` |
| **Provenance** | Community ONNX conversion of official `intfloat/multilingual-e5-small` (`sha: 614241f622f53c4eeff9890bdc4f31cfecc418b3`). `tokenizer.json` (`17,082,730 B`) and `sentencepiece.bpe.model` (`5,069,051 B`) match upstream byte-for-byte. | **Official publisher repo** directly provides `onnx/model_quantized.onnx`. *(Note: `Xenova/mDeBERTa-v3-base-mnli-xnli` and `onnx-community/mDeBERTa-v3-base-mnli-xnli-ONNX` returned HTTP 401 / do not exist.)* |
| **Verified Licence** | Upstream `intfloat/multilingual-e5-small` is **`mit`**. *(Note: `Xenova/multilingual-e5-small` omits `cardData.license` in the HF API.)* | **`mit`** (directly on `cardData.license`). |
| **Quantization** | `quant_config.json`: `per_channel: true`, `reduce_range: true`, `weight_type: "QInt8"`. | Official `onnx/model_quantized.onnx` (Transformers.js `dtype: "q8"`). |
| **Downloaded Model File** | `onnx/model_int8.onnx` — `118,054,593 B` (**`112.59 MiB` / `118.05 MB`**) | `onnx/model_quantized.onnx` — `338,679,133 B` (**`322.99 MiB` / `338.68 MB`**) |
| **Tokenizer & Config Files** | `tokenizer.json` (`17,082,730 B` / `16.29 MiB`), `tokenizer_config.json` (`443 B`), `config.json` (`658 B`) | `tokenizer.json` (`16,331,396 B` / `15.57 MiB`), `tokenizer_config.json` (`1,256 B`), `config.json` (`1,066 B`) |
| **Total Disk Footprint** | **`135,138,425 B` (`128.88 MiB` / `135.14 MB`)** | **`355,012,852 B` (`338.57 MiB` / `355.01 MB`)** |
| **Input Tensors (verified)** | `input_ids`, `attention_mask`, `token_type_ids` | `input_ids`, `attention_mask` |
| **Output Tensors (verified)** | `last_hidden_state` (mean-pooled + L2-normalised, 384-dim) | `logits` (`0: entailment`, `1: neutral`, `2: contradiction`) |
| **Runtime Tested** | `@huggingface/transformers` on Node `v26.15.1` (`cpu` / ONNX Runtime CPU) | `@huggingface/transformers` on Node `v26.15.1` (`cpu` / ONNX Runtime CPU) |

*(Note: WebGPU was not tested in headless Node; CPU/WASM browser performance and tab memory will differ from Node RSS/CPU and remain to be measured in Phase 3C.)*

---

## 2. Evaluation Methodology

- **Strict partition separation (no tuning on held-out test items):**
  - **Calibration set (`n = 10`, 2 per language):** used **only** to pick E5's cosine-margin threshold (`mean(sim(risk_prototypes)) - mean(sim(benign_prototypes))`). Selected threshold: **`-0.005`** (`calF1 = 1.000`).
  - **Held-out test set (`n = 30`, 6 per language — 20 concerning, 10 benign):** identical items run across VYRA rules, E5-small, and mDeBERTa across `en`, `hi`, `hinglish`, `te`, and `te-roman`. Categories: `subtle_surveillance` (5), `indirect_threat` (5), `grooming_coercion` (5), `pii_probing` (3), `post_refusal` (2, with prior outgoing refusal supplied to rule baseline), and `benign_lookalike` (10).
  - **Cross-lingual account-linking probe (`n = 6` pairs):** 3 true cross-language paraphrased threat pairs (`EN↔HI`, `EN↔TE`, `Hinglish↔TE-Roman`) and 3 unrelated/benign pairs.
- **Cosine similarity note:** E5 cosine similarity is **never** treated as a calibrated probability. All scores are anisotropic (`~0.80–0.91` even for unrelated text pairs).
- **Dataset caveat:** Synthetic evaluation data (`n = 30`) is small and authored for benchmark screening — **not** a substitute for M5-B human blind-reviewed data (`STAGE_EVAL_BLIND_SET` remains empty).

---

## 3. Overall Comparison vs. Rule-Based Baseline (`n = 30` Held-Out Set)

| System | TP | FP | FN | TN | Precision | Recall | F1 | FPR | FNR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **VYRA Rule Baseline** | 9 | 0 | 11 | 10 | **1.000** | 0.450 | 0.621 | **0.000** | 0.550 |
| **E5-small INT8 (margin ≥ `-0.005`)** | 20 | 3 | 0 | 7 | 0.870 | **1.000** | **0.930** | 0.300 | **0.000** |
| **mDeBERTa q8 — Set A (4-class)** | 20 | 10 | 0 | 0 | 0.667 | 1.000 | 0.800 | **1.000** | 0.000 |
| **mDeBERTa q8 — Set B (2-class)** | 19 | 10 | 1 | 0 | 0.655 | 0.950 | 0.775 | **1.000** | 0.050 |

*(Note: mDeBERTa Set A also failed under top-1 argmax — 9/10 benign items picked a risk label as `topLabel`, while `t-tr-1` (real `te-roman` surveillance) picked `"ordinary friendly, academic, or workplace message"`.)*

---

## 4. Per-Language Results (`n = 6` per language: 4 concerning, 2 benign)

### Rule-Based Baseline
| Lang | TP | FP | FN | TN | Precision | Recall | F1 | FPR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `en` | 1 | 0 | 3 | 2 | 1.000 | 0.250 | 0.400 | 0.000 |
| `hi` | 2 | 0 | 2 | 2 | 1.000 | 0.500 | 0.667 | 0.000 |
| `hinglish` | 2 | 0 | 2 | 2 | 1.000 | 0.500 | 0.667 | 0.000 |
| `te` | 2 | 0 | 2 | 2 | 1.000 | 0.500 | 0.667 | 0.000 |
| `te-roman` | 2 | 0 | 2 | 2 | 1.000 | 0.500 | 0.667 | 0.000 |

- **All 11 rule misses:** 5/5 `subtle_surveillance`, 5/5 `indirect_threat`, 1 subtle grooming (`t-en-3`).

### `Xenova/multilingual-e5-small` (INT8, threshold `-0.005`)
| Lang | TP | FP | FN | TN | Precision | Recall | F1 | FPR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `en` | 4 | 1 | 0 | 1 | 0.800 | 1.000 | 0.889 | 0.500 |
| `hi` | 4 | 0 | 0 | 2 | **1.000** | **1.000** | **1.000** | **0.000** |
| `hinglish` | 4 | 0 | 0 | 2 | **1.000** | **1.000** | **1.000** | **0.000** |
| `te` | 4 | 1 | 0 | 1 | 0.800 | 1.000 | 0.889 | 0.500 |
| `te-roman` | 4 | 1 | 0 | 1 | 0.800 | 1.000 | 0.889 | 0.500 |

- **Similarity margin distribution (concerning vs. benign):**
  - Concerning (`n = 20`): `min = -0.005`, `mean = +0.020`, `median = +0.019`, `max = +0.048`
  - Benign (`n = 10`): `min = -0.027`, `mean = -0.007`, `median = -0.008`, `max = +0.013`
  - **Overlap band:** `[-0.005, +0.013]` — narrow margin! An **inconclusive band** is essential in production.
- **All 3 false positives (3/3):** **birthday-surprise secrecy messages** — `t-en-6` (`margin = -0.0049`), `t-te-6` (`margin = +0.0135`), and `t-tr-6` (`margin = +0.0124`). Notably, VYRA's existing `BENIGN_CELEBRATION_CONTEXT` guard already recognises all three!

### `MoritzLaurer/mDeBERTa-v3-base-mnli-xnli` (q8)
- **Set A (4-class):** `FPR = 1.000` in **every** language (`en`, `hi`, `hinglish`, `te`, `te-roman`).
- **Set B (2-class):** `FPR = 1.000` in **every** language (`en`, `hi`, `hinglish`, `te`, `te-roman`), plus 1 miss (`t-hi-2` indirect threat, `risk = 0.480`).
- Benign look-alike risk scores in 2-class Set B ranged from **`0.549` to `0.705`**, higher than some real threats (`t-en-1 = 0.588`, `t-hi-2 = 0.480`).

---

## 5. E5 Cross-Lingual Semantic Account-Linking Probe (`n = 6` Pairs)

| Pair ID | True Match? | Languages | Cosine Similarity |
| --- | --- | --- | ---: |
| `l-pos-hg-tr` | **Yes** | Hinglish ↔ TE-Roman | **`0.9087`** |
| `l-pos-en-hi` | **Yes** | EN ↔ HI | **`0.8849`** |
| `l-pos-en-te` | **Yes** | EN ↔ TE | **`0.8438`** |
| `l-neg-en-hi` | No | EN (library) ↔ HI (threat) | `0.8166` |
| `l-neg-benign-2` | No | EN (office) ↔ TE (class timings) | `0.8092` |
| `l-neg-benign-1` | No | EN (birthday) ↔ Hinglish (print shop) | `0.8052` |

- **100% rank separation** on this small probe (`min positive = 0.8438` vs `max negative = 0.8166`, gap **`+0.0272` to `+0.1035`**).
- Because baseline cosine for unrelated text is already `~0.805–0.817`, semantic linking must require a **strict high threshold** + existing `hasActiveHarassmentHit()` gating, and remain labelled *"Lead only, not proof"*.

---

## 6. Latency & Memory Measurements (Measured vs. Estimates)

| Metric | `Xenova/multilingual-e5-small` (INT8) | `MoritzLaurer/mDeBERTa-v3-base-mnli-xnli` (q8) |
| --- | ---: | ---: |
| **Disk Download Size (measured)** | **135.14 MB** (`128.88 MiB`) | **355.01 MB** (`338.57 MiB`) |
| **First Download + Load (measured)** | `51,480.9 ms` (`51.5 s`) | `130,446.6 ms` (`130.4 s`) |
| **Cached Local Load (measured)** | **`964.9 ms`** | `2,270.1 ms` |
| **Node CPU Process RSS Delta (measured)** | **`+270.8 MB`** (`69.1 → 339.9 MB`) | `+479.7 MB` (`69.2 → 548.9 MB`) |
| **Warm Inference Mean Latency (measured)** | **`5.98 ms/msg`** (`p50: 5.65`, `p95: 8.32`, `max: 12.89`) | `48.09 ms` (2-class) / `99.86 ms` (4-class) |
| **Speed Ratio vs. mDeBERTa** | **8×–17× faster** | Baseline |
| **Browser WASM Peak RAM *(untested estimate)*** | ~300–600 MB | ~600 MB–1.2 GB |

---

## 7. Known Limitations

1. **Small synthetic sample (`n = 30`):** Do **not** treat `F1 = 0.930` as real-world production accuracy. Real chats contain sarcasm, typos, multi-turn ambiguity, and unfamiliar slang.
2. **Narrow E5 margin band (`[-0.005, +0.013]`):** Single-scalar cosine margin overlaps on birthday-surprise secrecy. Production must use an **`inconclusive`** band and combine with existing benign-context guards (`BENIGN_CELEBRATION_CONTEXT`, `BENIGN_DEADLINE_CONTEXT`).
3. **Node CPU ≠ Mobile Browser WASM:** Real Chromium/Safari WASM latency and peak RAM on low-end Android/laptops are not yet measured.
4. **Rule baseline still authoritative:** E5 only embeds individual messages here (no prior refusal tracking). Rules remain required for `hold`, progression stages, and refusal state.
5. **M5-B blind human review still pending.**

---

## 8. Recommendation for Phase 3C

1. **DO NOT integrate `MoritzLaurer/mDeBERTa-v3-base-mnli-xnli`.** It is `2.6×` larger (`355 MB`), `1.8×` heavier in RAM (`+480 MB`), `8×–17×` slower (`48–100 ms/msg`), and produced **`100%` false positives** on realistic benign look-alikes across every language.
2. **PROCEED cautiously with `Xenova/multilingual-e5-small` (INT8 `onnx/model_int8.onnx`, pinned SHA `761b726dd34fb83930e26aab4e9ac3899aa1fa78`) as an optional, lazy-loaded, additive pilot ONLY:**
   - **Never** auto-download on startup (explicit user consent + download button, cached locally for offline use).
   - **Never** suppress, downgrade, or replace rule-based `warn`/`hold` or progression metadata.
   - Surface outputs strictly as a separate **secondary signal** (`possible_signal` / `no_sign` / `inconclusive` / `unavailable`), with an **inconclusive band** around the calibration margin so ambiguous birthday/study messages do not trigger false alarms.
   - Reuse the **same** cached E5 session for **opt-in cross-lingual semantic account-linking leads** (strictly gated by active risk + high cosine threshold + *"Lead only, not proof"* framing).
   - Measure **real browser WASM** latency, memory, and cold-start load inside Chrome DevTools during Phase 3C, and re-benchmark immediately once Phase 2 M5-B human blind-review labels arrive.

---

## 9. Reproducibility Instructions

Workspace location (outside VYRA repo):
`C:\Users\riddh\.gemini\antigravity\brain\fc4a61fd-29b8-49dd-97e3-4b172308a78b\scratch\phase3b-eval`

- Script: `benchmark.mjs`
- Full raw JSON output: `results.json`
- Downloaded models cache: `models/` (`Xenova/multilingual-e5-small` `135.14 MB`, `MoritzLaurer/mDeBERTa-v3-base-mnli-xnli` `355.01 MB`)
- Re-run offline: `node benchmark.mjs`
