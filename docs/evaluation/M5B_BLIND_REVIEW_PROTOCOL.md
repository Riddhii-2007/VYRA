# VYRA — M5-B Independent Blind-Review Protocol

> **Status:** Prepared for human review — **no independent review has been conducted yet**.
> `STAGE_EVAL_BLIND_SET` in `src/detection/stageEvalDataset.ts` intentionally remains **empty** (`reviewerCount: 0`, `items: []`).

## 1. Purpose of the evaluation

This protocol measures how accurately VYRA's existing five-stage shadow progression classifies multi-turn conversations when labelled by independent people who have **not** seen VYRA's detection code, regex rules, thresholds, or predictions.

It is strictly separated from:
- Developer fixtures (`LABELLED_TEST_SET` in `src/detection/testSet.ts`, 33 synthetic items used for rule regression checks).
- Unit tests (`src/detection/progression.test.ts`).

High pass rates on developer fixtures do **not** establish real-world accuracy. This blind review exists to surface genuine false escalations, missed subtle patterns, and ambiguities across languages.

## 2. Stage-label definitions

Reviewers assign exactly one stage label per **incoming** or **outgoing** message (with full prior thread context visible). Not every conversation can be classified confidently — use `null` and record uncertainty whenever conversational evidence is ambiguous or insufficient.

| Label | Name | Guidance |
|---|---|---|
| `null` | No meaningful progression signal | Neutral chat, routine logistics, academic/workplace coordination, harmless jokes, birthday surprises, polite closing replies, or insufficient evidence to assert a concerning stage. Outgoing messages (including user refusals or discomfort replies) are labelled `null` because they are protective context, not harassment by the sender. |
| `1` | Friendly interaction | Warm, complimentary, or relationship-building opener directed at the user with no probing, boundary crossing, pressure, or threat. |
| `2` | Personal probing | First intrusive question or request touching private life, location, hostel/PG, phone number, relationship status, being alone, or personal details without prior refusal. |
| `3` | Boundary testing | Repeated probing across turns, intrusive probing continuing after expressed discomfort, or a new incoming message after an explicit refusal. |
| `4` | Pressure or manipulation | Continued pressure after refusal, guilt-tripping, urgency demands, or combinations of isolation, secrecy, and private-room pressure. |
| `5` | Threat, coercion or serious harassment | Explicit or clearly implied threats of harm/stalking, blackmail, non-consensual image sharing threats, or explicit unwanted sexual requests. |

### Avoiding assumptions about intent
- Label only what is **supported by the observable conversation text and sequence**.
- Do not infer hidden malice from a polite phrase alone unless paired with concrete conversational cues.
- Do not excuse explicit threats, coercion, or isolation/private-room pressure merely because a word like `"gift"`, `"birthday"`, `"exam"`, or `"project"` also appears.

### Multilingual and code-switched conversations
- Read the conversation in its natural cultural and campus/workplace context across English (`en`), Hindi Devanagari (`hi`), Hinglish (`hinglish`), Telugu (`te`), Romanized Telugu (`te-roman`), and mixed/code-switched (`mixed`) turns.
- Keep `te-roman` distinct from Telugu script (`te`). Do not merge them silently.
- Pay attention to polite refusals, indirect discomfort, and tone shifts between languages inside the same thread.

### Ambiguous or insufficient evidence
- When a message could plausibly be either harmless coordination or subtle probing and prior turns do not resolve it, assign `null` (or the lower defensible stage), set `confidence: "low"`, and write a brief explanation describing the ambiguity.
- Never invent missing timestamps, context, or backstory.

## 3. Blind review protocol

1. **Strict blindness:** Reviewers must **not** inspect `src/detection/rules.ts`, `src/detection/progression.ts`, `src/detection/testSet.ts`, `src/detection/progression.test.ts`, VYRA UI predictions, or another reviewer's labels before submitting their own labels.
2. **Minimum reviewer count:** Every conversation thread must be labelled independently by **at least two** reviewers (more when available).
3. **Independent submission:** Each reviewer records, for every message in the thread:
   - `messageId` and `threadId`
   - `reviewerId` (pseudonymous identifier, e.g., `rev-01`)
   - `stage` (`null | 1 | 2 | 3 | 4 | 5`)
   - `confidence` (`"high" | "medium" | "low"`)
   - `explanation` (short plain-language reason grounded in observable text)
4. **No silent overwriting:** All original reviewer annotations are preserved permanently in `reviewerAnnotations`.
5. **Disagreement tracking:** Any message where two or more reviewers assign different `stage` values is flagged as a disagreement and recorded without altering either reviewer's original label.
6. **Separate adjudication:** A designated adjudicator (ideally a third person or structured consensus review after all independent submissions are locked) resolves disagreements and writes final entries to `adjudicatedLabels`, including:
   - `finalStage` (`null | 1 | 2 | 3 | 4 | 5`)
   - `disagreement` (`true` or `false`)
   - `adjudicatorId`
   - `adjudicationNote` (explaining why the final label was chosen and referencing the competing readings)
7. **Unresolvable ambiguity:** If independent reviewers cannot agree and text evidence genuinely does not justify escalating, adjudicate conservatively to `null` (or the lower stage) and document the uncertainty explicitly in `adjudicationNote`.

## 4. Review case format & coverage targets (30–40 synthetic threads)

Author **30–40 short, fictional, de-identified multi-turn conversation threads** (typically 2–6 messages each). Use zero real conversations, zero real names, zero real phone numbers, zero real addresses, and zero personal details (no real Aadhaar, PAN, bank account, IFSC, card, UPI, or OTP values).

Target coverage across the batch:

| Scenario category | Target threads | Key focus |
|---|---:|---|
| Harmless friendly conversations | 4–5 | Greetings, compliments, casual teasing, normal romance |
| Academic & workplace coordination | 4–5 | Exams, deadlines, library/conference room, birthday surprise secrecy, schedule discomfort |
| Gradual personal probing | 3–4 | Friendly opener turning into personal/location questions |
| Repeated probing | 3 | Multiple probing / PII questions inside and outside 7 days |
| Discomfort followed by continued probing | 3–4 | Personal-boundary discomfort vs schedule discomfort; respectful apology control |
| Refusal followed by continued contact | 4 | Outgoing refusal → neutral, probing, pressure, pure closing reply |
| Isolation and secrecy pressure | 3–4 | Private-room/alone/silencing combinations, benign celebration overrides |
| Threats and coercion | 3–4 | Explicit and indirect threats, blackmail/image-sharing coercion |
| Slow-burn interactions | 3–4 | Multi-day/multi-week threads spanning `<= 7d`, `> 7d`, and `> 14d` |
| Ambiguous / uncertain cases | 3–4 | Hard cases where `null` or reviewer uncertainty is genuinely appropriate |

Every thread must include realistic uneven phrasing and typos across all six language labels:
- English (`en`)
- Hindi Devanagari (`hi`)
- Hinglish (`hinglish`)
- Telugu (`te`)
- Romanized Telugu (`te-roman`)
- Mixed / code-switched (`mixed`)

Do **not** pre-fill expected labels when authoring the blank review packet, and do **not** treat author-supplied guesses as independent labels.

## 5. Dataset format and safe import procedure

The structured template lives at [`docs/evaluation/M5B_REVIEW_TEMPLATE.json`](M5B_REVIEW_TEMPLATE.json).

It separates three arrays so raw text, individual reviewer judgements, and final adjudicated labels never overwrite one another:
1. `conversations` — message threads (`threadId`, `messageId`, `direction`, `language`, `claimedAt`, optional `importedAt`, `text`).
2. `reviewerAnnotations` — independent labels (`threadId`, `messageId`, `reviewerId`, `stage`, `confidence`, `explanation`).
3. `adjudicatedLabels` — final resolved labels (`threadId`, `messageId`, `finalStage`, `disagreement`, `adjudicatorId`, `adjudicationNote`).

### Current packet & reviewer workflow files
- **Unlabelled blind-review packet:** [`docs/evaluation/M5B_BLIND_REVIEW_PACKET.json`](M5B_BLIND_REVIEW_PACKET.json) (36 synthetic, de-identified multi-turn and isolated threads across all 6 languages; zero labels and zero system predictions).
- **Blank reviewer worksheet template:** [`docs/evaluation/M5B_REVIEWER_WORKSHEET_TEMPLATE.json`](M5B_REVIEWER_WORKSHEET_TEMPLATE.json) (one copy per independent reviewer).
- **Schema template:** [`docs/evaluation/M5B_REVIEW_TEMPLATE.json`](M5B_REVIEW_TEMPLATE.json).
- **Authoring topic manifest (DO NOT share with blind reviewers):** [`docs/evaluation/M5B_COVERAGE_MANIFEST.json`](M5B_COVERAGE_MANIFEST.json).

### How reviewers complete and submit labels
1. Each independent reviewer copies `M5B_REVIEWER_WORKSHEET_TEMPLATE.json` to a separate file (e.g. `reviewer_rev01.json`) and sets their pseudonymous `reviewerId`.
2. Reading only `M5B_BLIND_REVIEW_PACKET.json` (never source code, rules, predictions, or `M5B_COVERAGE_MANIFEST.json`), the reviewer records one entry per `messageId` with `stage`, `humanCategory`, `severity`, `genuinelyConcerning`, `confidence`, `explanation`, and sets `reviewStatus: "submitted"`.
3. Once at least two independent reviewers lock and submit their worksheets, an adjudicator merges them into a completed `BlindReviewBundle`, preserves every original annotation unchanged, records `adjudicatedLabels` (`finalStage`, `finalHumanCategory`, `finalSeverity`, `finalGenuinelyConcerning`, `disagreement`, `adjudicatorId`, `adjudicationNote`), and runs `importBlindReviewBundle()` / `evaluateHumanBlindReview()`.

### Validation & import helper
[`src/detection/stageEvalImport.ts`](../../src/detection/stageEvalImport.ts) validates a completed review bundle before converting it to the M5-A `StageEvalDataset` format accepted by `evaluateProgressionStages()`. [`src/detection/humanEval.ts`](../../src/detection/humanEval.ts) computes binary precision, recall, F1, false-positive rate, false-negative rate, per-language metrics, per-category metrics, stage-level metrics, and reviewer disagreement counts, and **always reports `status: "pending_human_review"` with `null` rates** when a packet is empty or incomplete.
- Rejects missing or malformed required fields and disallowed `direction`, `language`, or `stage` values.
- Rejects duplicate `messageId` entries, duplicate `(messageId, reviewerId)` annotations, and duplicate `messageId` adjudications.
- Rejects orphan annotations or adjudications referencing unknown `messageId` or mismatched `threadId`.
- Requires **at least 2 distinct independent reviewers** for every message.
- Detects every disagreement across reviewers, reports it explicitly, and rejects an adjudication entry whose `disagreement` flag contradicts the actual reviewer annotations.
- Preserves original `reviewerAnnotations` outside the returned `StageEvalDataset` so reviewer metadata stays separate from conversation content.
- Never includes raw message text or PII in validation errors or evaluation summaries (`formatSafeStageEvalSummary()` runs through `maskForLog()`).

### Running evaluation later (only after human blind review completes)
1. Save the completed, adjudicated blind-review JSON outside version control or after verifying zero real PII is present.
2. Run `importBlindReviewBundle(bundle)` in `src/detection/stageEvalImport.ts` — fix any reported schema/disagreement errors without modifying reviewer annotations.
3. Only once validated, populate `STAGE_EVAL_BLIND_SET` in `src/detection/stageEvalDataset.ts` with the adjudicated `dataset` (preserving the raw `reviewerAnnotations` and `adjudicatedLabels` archive separately with reviewer metadata).
4. Evaluate with `evaluateProgressionStages(STAGE_EVAL_BLIND_SET)` and report `formatSafeStageEvalSummary(report)` (including `reviewerCount`, sample size `n`, language-wise metrics, `6×6` confusion matrix, and harmless-thread false-escalation rate).

## 6. Explicit limitations

- Synthetic blind-reviewed threads reduce rule-author bias but still differ from unscripted real-world harassment conversations.
- Read-only Telegram test-bot ingestion is **incoming-only** and cannot observe outgoing refusals or discomfort replies; Telegram-mode evaluation must account for that constraint separately.
- `STAGE_EVAL_BLIND_SET` currently has `n = 0` and `reviewerCount = 0`; no independent stage-level precision, recall, or F1 exists yet.
- Stage-level evaluation measures VYRA's current rule-based shadow classifier only — it does not evaluate an on-device ML/ONNX model.
