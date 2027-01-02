# VYRA — P-C Media Protection & Manipulation Analysis Report

> **Honesty & Scope Notice:** Reliable ONNX face-swap / deepfake detection is **not** implemented or bundled in P-C. P-C combines existing validated image-safety controls and perceptual image reuse detection with **local, non-proof metadata + pixel-consistency heuristics** inside the existing Web Worker.

---

## 1. Existing Image Protection Reused (Unchanged)

- **Magic-byte validation:** JPEG, PNG, and WebP signatures only (`detectImageMimeFromBytes()`).
- **Size & decompression-bomb limits:** `5 MiB` max file size, `8,192 px` max side, `40 MP` max pixel area (`readImageDimensionsFromBytes()`, `validateImageDimensions()`).
- **Dedicated Web Worker decoding & re-encoding:** `imageSafety.worker.ts` decodes off the main thread and renders a re-encoded preview copy rather than raw untrusted bytes.
- **Cryptographic & perceptual hashing:** SHA-256 byte hash (`hashBytes()`) + worker-backed 64-bit dHash (`computeBlobDHash()`).
- **Encrypted persistence:** AES-GCM `db.mediaBlobs` storage with SHA-256 verification on reopen (`loadAndVerifyEncryptedMediaBlob()`).
- **Protected View masking:** Held filenames and details masked across `InboxScreen`, `CaseScreen`, `AttackGraphScreen`, `accountLinker.ts`, and `EvidenceScreen` (P-A1.1–P-A1.3).

---

## 2. Clear Category Separation

| Domain | Label | Meaning |
|---|---|---|
| **Image reuse** (`imageReuse.ts`) | **Exact duplicate** | Identical SHA-256 file bytes. |
| **Image reuse** (`imageReuse.ts`) | **Likely image reuse** | Different bytes, dHash distance `0` (e.g. resized or recompressed). |
| **Image reuse** (`imageReuse.ts`) | **Similar image** | Different bytes, dHash distance `1..10` (not proven identical). |
| **Manipulation check** (`imageForensics.ts`) | **Potential manipulation** | AI-generator metadata marker, or strong local block-variance anomaly. Review cue only — never proof. |
| **Manipulation check** (`imageForensics.ts`) | **Inconclusive** | No strong heuristic signal found (or pixel check unavailable). **Never** means `"real"`, `"authentic"`, `"safe"`, or `"virus-free"`. |
| **Manipulation check** (`imageForensics.ts`) | **Unable to analyse** | Empty, oversized, corrupted, or unsupported file signature/dimensions. |

Perceptual hashing (dHash) is **strictly separate** from manipulation analysis and is never treated as deepfake detection.

---

## 3. Implemented Forensic Techniques (100% On-Device)

1. **Container metadata marker inspection (`inspectContainerMetadata()`):**
   - Scans up to the first `256 KiB` of JPEG/PNG/WebP header bytes for fixed safe marker categories only: AI-generator mentions (`metadata_ai_generator_marker`), image-editor mentions (`metadata_editor_marker`), and C2PA / Content Credentials mentions (`metadata_c2pa_marker`).
   - **Privacy:** Never extracts, stores, or logs raw EXIF values, GPS coordinates, author names, or camera serials.
2. **Local block Laplacian-variance consistency check (`analyzeRgbaManipulationCues()`):**
   - Runs inside `imageSafety.worker.ts` (`kind: 'forensics'`).
   - Measures edge/noise variance across 16×16 (or 8×8) blocks and reports raw `varianceRatio` and `outlierFraction` (never a fabricated confidence percentage).
   - Flags only sharp localized outlier patches (`varianceRatio >= 12` and `0.02 <= outlierFraction <= 0.30`).

---

## 4. Documented ONNX Model Options (NOT Integrated / Requires Approval)

| Model | Architecture | License | Approx. Size | Status & Limitations |
|---|---|---|---|---|
| `onnx-community/ai-image-detection-ONNX` | ViT-Base (`google/vit-base-patch16-224-in21k` fine-tune) | **Apache 2.0** | `~343 MB` full ONNX (`~163 MB` smaller variants) | **Not integrated.** Large download; accuracy on unseen modern generators, Indian-context photos, and messaging-app recompression is unverified. |
| `onnx-community/Deep-Fake-Detector-v2-Model-ONNX` | ViT-Base fine-tune | Verify repo card before adoption | `~343 MB` full ONNX | **Not integrated.** Face-manipulation accuracy across diverse skin tones, low light, and recompression is unverified. |

Per `AGENTS.md` Stage 6, no manipulation ML model is downloaded automatically; unseen-generator testing and explicit user approval remain required before integrating any classifier.

---

## 5. Known Limitations & Unsupported Capabilities

- **No reliable deepfake / face-swap detection** is currently active.
- **No C2PA cryptographic signature verification** (presence of a `c2pa` marker is noted as unverified only).
- **Messaging apps strip metadata** (absence of markers proves nothing).
- **Screenshots, memes, bokeh/portrait blur, and heavy compression** can trigger false `Potential manipulation` heuristic cues.
- **No raw Chromium `OffscreenCanvas` verification** in headless Vitest (unit/UI tests use deterministic fake workers).
- **No video analysis, screenshot OCR, or face matching** (explicitly out of scope per `AGENTS.md`).
