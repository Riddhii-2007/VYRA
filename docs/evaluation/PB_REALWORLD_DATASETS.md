# VYRA — P-B Real-World Multilingual Dataset Assessment

> **Evidence Integrity Notice:** No external dataset was downloaded, trained on, or reported with fabricated numbers in this phase. This document records verified public dataset candidates, their licensing/ethical caveats, why offensive-language tweets are **not** equivalent to multi-turn harassment/stalking, and the explicit Telugu gap.

---

## 1. Candidate Real-World Datasets Reviewed

| Dataset | Languages | Task / Size | Verified License Notes | Suitability for VYRA |
|---|---|---|---|---|
| **`sahinurlaskar/MC-Hinglish1.0`** *(Hugging Face)* | Hindi–English code-mixed (**Hinglish**) | Multi-class cyberbullying tweets (`8,400` comments: age, gender, religion, mockery, abusive, offensive, not-cyberbullying) | Verify dataset card before commercial distribution (academic datasets commonly use `CC BY 4.0` or `CC BY-NC 4.0`). | **Partial (single-turn tweets only).** Useful to measure overt Hinglish false-positive/recall behaviour, **not** multi-turn grooming, post-refusal persistence, or private-room pressure. |
| **HASOC / TRAC shared tasks** | English, Hindi, Marathi, Bengali *(no Telugu in core classic tracks)* | Hate speech, offensive content, overt/covert aggression | Shared-task / academic research terms (commonly non-commercial / registration-bound). | **Partial (aggression/offensiveness only).** Misses polite surveillance, subtle threats, and boundary-testing progression. |
| **Bohra et al. Hindi–English hate speech / IndicBERT resources** | Hinglish, Hindi | Binary hate/offensive speech | Check exact repository license (`CC BY` / academic non-commercial caveats). | **Limited.** Binary hate-speech labels do not distinguish legitimate disagreements, harmless banter, or refusal escalation. |
| **Real-world Telugu harassment / stalking datasets** | **Telugu (`te`) & Romanized Telugu (`te-roman`)** | — | — | **GAP — No verified, openly licensed, multi-turn Telugu online harassment / stalking / coercion dataset was identified.** |

---

## 2. Why Abusive-Language Datasets ≠ VYRA Harassment Detection

1. **Single-turn toxicity vs. behavioural progression:** Public tweet datasets label isolated posts as *hateful* or *offensive*. VYRA's core problem is **multi-turn escalation** (friendly opener → probing → refusal → continued contact → pressure → threat), polite stalking (`"nice blue kurti near the second gate"`), and coercion without profanity.
2. **Domain mismatch:** Twitter/X public replies contain political/religious slurs and celebrity debates that differ dramatically from private 1:1 harassment directed at women in campus/workplace chats.
3. **Cultural & transliteration skew:** Indic romanization varies heavily (`epudu`/`eppudu`, `kaluddam`/`kaludham`, `ur`/`your`). Models benchmarked on Devanagari or Telugu script alone do **not** validate Romanized speech.
4. **Class imbalance & annotation noise:** Hate-speech datasets often suffer severe imbalance and inter-annotator disagreement around sarcasm, reclaimed terms, and benign teasing.
5. **Translation bias:** Machine-translated English datasets fail to capture Indian English, Hinglish code-switching, kinship terms, and indirect Telugu warnings — **translated sets must never be reported as real-world Indic validation**.

---

## 3. Privacy, Ethics, and Data-Governance Rules

- Never scrape private chats, DMs, or victim submissions without explicit, informed, revocable consent and ethics review.
- Verify exact license terms (`CC BY 4.0` vs `CC BY-NC 4.0`) before integrating any external dataset into a reproducible evaluation harness or commercial release.
- Strip usernames, phone numbers, addresses, and identifying URLs before storing evaluation fixtures.
- Never copy external evaluation text into Production `src/` or Service Worker caches.

---

## 4. Required Reproducible Evaluation Pipeline (When Licensed Data Is Approved)

1. **Strict split isolation:** Separate calibration (`dev`), validation (`val`), and held-out test (`test`) sets stratified by language and category. Group by **thread/author** where available to prevent leakage.
2. **Required metrics per language and per category:**
   - Precision, Recall, F1
   - False-positive rate (FPR) and False-negative rate (FNR)
   - Calibration/overlap band analysis (`inconclusive` rate)
   - Support counts (return `null` / `n/a` when denominator is `0`, never `1.0`)
3. **Mandatory difficult negative slices:** birthday surprises, delivery/courier address requests, study/library coordination, harmless compliments, ordinary disagreements, and polite post-refusal closing replies.
4. **Reporting rule:** Always separate (a) synthetic developer fixtures (`LABELLED_TEST_SET`, `n=33`), (b) M5-B independent human blind review (`M5B_BLIND_REVIEW_PACKET.json`, 36 synthetic threads awaiting ≥2 independent human reviewers), and (c) external real-world datasets. Never merge them into one headline accuracy score.
