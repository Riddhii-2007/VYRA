# VYRA — AGENTS.md Project Rules

## 1. Product Overview

VYRA is a privacy-first web application that helps women facing online harassment.

It connects abusive interactions from separate accounts into one explainable case, flags potentially manipulated images, maintains tamper-evident evidence logs, and prepares complaint packs for official reporting.

The experience must be calm, clear, and victim-centred. Users may be frightened or overwhelmed. Never pressure users into taking an action. Users remain in control of their evidence and decisions.

## 2. Technology Stack

- Frontend: React, Vite, TypeScript (strict mode), Tailwind CSS.
- 3D: Three.js using `@react-three/fiber` and `@react-three/drei`.
- Local storage: Dexie with IndexedDB.
- Cryptography: Web Crypto API.
- Background processing: Web Workers.
- On-device AI: Transformers.js / ONNX Runtime Web.
- Backend: FastAPI (Python).

The FastAPI backend has exactly one responsibility: timestamping evidence.

It receives only the latest evidence-chain SHA-256 hash. It must never receive messages, images, names, account details, or other private content.

The application must continue working offline.

## 3. Visual Identity and Design Direction

The approved visual identity is **Archival Slate and Tarnished Brass** (one dark theme).

### Approved colour palette

Define all colours as CSS variables. Never hardcode HEX values in components.

- Background: `#121619`
- Surface: `#1B2226`
- Elevated surface: `#242D33`
- Primary text: `#F2EFE9`
- Secondary text: `#A7B0B5`
- Accent: `#C9A25B`
- Text on accent: `#121619`
- Hairline border (decorative dividers only): `#3D4952`
- Control border (inputs, selects, secondary buttons; meets 3:1 UI contrast): `#60717D`
- Success: `#7FBE9F`
- Danger: `#E87B6C`

The visual direction must feel intentionally art-directed, calm, distinctive, sophisticated, and human-designed.

### Visual rules

- Use this one approved dark theme initially.
- Do not introduce a separate AI mode.
- Do not add a light theme unless explicitly requested.
- Use the accent colour `#C9A25B` purposefully (primary actions, active tab underline, focused links, key verified connections), not everywhere.
- Danger colour `#E87B6C` must represent actual threats, broken chain records, or critical errors only.
- Never communicate risk or verification status using colour alone.
- Maintain WCAG AA accessibility (and 3:1 non-text contrast for interactive control boundaries).
- Use clear, readable typography.
- Keep layouts responsive, including 360px mobile screens.
- Use sentence case.
- Keep content lines comfortably readable, ideally under 75 characters.

### Typography

Use:
- Newsreader for major page titles (`h1`) and spacious top-level section headings (`h2`) only, weights 500 and 600. Do not use weight 700 in dark mode.
- Atkinson Hyperlegible for all body text, buttons, forms, navigation, compact headings (`h3` and below), and quoted evidence messages, weights 400 and 700. Never render quoted evidence messages in Newsreader.
- Noto Sans Devanagari for Hindi.
- Noto Sans Telugu for Telugu.

Mixed-script rule: if a dynamic heading or Case title contains Devanagari or Telugu characters, render that heading in Atkinson Hyperlegible with the matching Noto Sans font so stroke weights stay balanced.

Self-host fonts using `@fontsource`.

Do not use Inter, Roboto, Poppins, or monospace fonts for ordinary interface labels.

Typography scale:
- 14px
- 16px
- 20px
- 25px
- 31px
- 39px

Recommended sizing:
- Major page titles (`h1`): Newsreader 500 or 600, 31px (39px on spacious Case headers, 25px on 360px screens).
- Spacious top-level section headings (`h2`): Newsreader 500, 25px.
- Compact headings (`h3` and below): Atkinson Hyperlegible 700, 20px or 16px.
- Body text: Atkinson Hyperlegible 400, 16px with 1.6 line height (1.7 for Devanagari and Telugu).
- Buttons, nav tabs, and table headers: Atkinson Hyperlegible 700, 14px or 16px.
- Secondary metadata, counts, and timestamps: Atkinson Hyperlegible 400, 14px with tabular numerals.

### Avoid these design patterns

- Purple-blue gradients.
- Glassmorphism.
- Glowing blobs.
- Decorative particle backgrounds.
- Generic AI dashboards.
- Repeated identical rounded-card layouts.
- Emoji icons, sparkles, robot or brain imagery.
- All-caps labels above headings.
- Highlighting a single word in a headline.
- Fade-and-slide animation on every section.
- Hover-lift effects on every card.
- Marketing language such as seamless, empower, revolutionise, and unleash.
- Lorem ipsum.
- Invented statistics, testimonials, or accuracy claims.

### Layout principles

- Left-aligned layouts.
- Strong visual hierarchy.
- Different content density for different tasks.
- Inbox should be compact.
- Case view should have more room for analysis and evidence.
- Every screen must have its own visual identity while remaining consistent with the overall design system.
- Use realistic, uneven fictional demo data with typos, mixed languages, and irregular timestamps.
- Provide distinct empty, loading, error, and undo states.
- Use a consistent spacing scale.
- Do not create a marketing landing page. Open directly into the product.

## 4. Animation and 3D Experience

There must be exactly TWO 3D scenes.

### Scene 1: Attack Graph

Visualise accounts, messages, and images as nodes in a spatial graph.

- Nodes should appear as evidence is discovered.
- Connections should form progressively.
- Connections must represent actual evidence-based relationships.
- Clicking a node must explain why it is connected.
- Particles may be used purposefully within this graph to represent evidence movement or connection formation.
- Do not use particles as decorative background effects.

### Scene 2: Evidence Chain

Visualise evidence records as solid blocks connected sequentially.

- Each record connects to the previous record.
- If a record is altered, the chain must visibly break at that record.
- The visualisation must communicate evidence integrity clearly.

### 3D implementation rules

- Use geometry created in code.
- Do not download external 3D models.
- Lazy-load 3D scenes.
- Aim for 60 FPS on a mid-range laptop.
- Pause animations when scenes are offscreen.
- Respect `prefers-reduced-motion`.
- Every 3D scene must have an accessible 2D alternative.
- Do not create additional 3D scenes.

### Custom Cursor

Create a distinctive custom cursor that complements the approved visual identity.

It may include:
- A subtle tracking ring.
- Restrained interaction feedback.
- Contextual states when hovering over evidence, graph nodes, and clickable controls.

Requirements:
- Do not make the cursor distracting.
- Preserve normal pointer behaviour on touch devices.
- Maintain keyboard accessibility.
- Do not hide the cursor unnecessarily.
- Cursor effects must not interfere with clicking or selecting text.

## 5. Privacy and Honesty Requirements

- Message and image content must never leave the user's device.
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

Do not add browser extensions, Android applications, URL scanning, or unrelated file-scanning features.

## 6. Eight-Stage Development Roadmap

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
- Encrypt records using AES-GCM with a passphrase-derived key.
- Hash each record using SHA-256.
- Include the previous record's hash.
- Hash media bytes separately.
- Separate claimed message time from VYRA import time.
- Export a case package signed using ECDSA.
- Create a separate verifier page that identifies the first broken record.

FastAPI must have exactly two endpoints:
1. Accept a SHA-256 hash and return it with server time and server signature.
2. Verify the timestamp receipt.

Reject all other fields.

Never place the private signing key in source code or the repository.

If offline, show "Not yet timestamped" and retry later.

Tests must confirm that changing, deleting, or reordering records causes verification failure.

### Stage 3: Abuse Detection

- Run detection in an on-device Web Worker.
- Use rules and a small multilingual ONNX model.
- Before selecting a model, present options with licence, size, and language support.
- Categories:
  - Threat.
  - Sexual harassment.
  - Coercion/blackmail.
  - Request for personal information.
  - None.
  - Inconclusive.
- Actions: Allow, Warn, Hold.
- Hold must be reversible with one tap and must explain why it happened.
- Provide an evaluation script and labelled test-set template.
- Report precision, recall, false positives, and inference time per message per language.

### Stage 4: Account Linking

Identify possible relationships using:
- Similar wording.
- Shared or near-identical images using perceptual hashing.
- Message bursts.
- Accounts appearing together.

Every link must show the evidence and its strength.

Links are leads, not proof of shared ownership or coordination.

Test harmless look-alikes to identify false links.

### Stage 5: 3D Visualisations

Implement exactly the two approved scenes:
1. Attack Graph.
2. Evidence Chain.

Both must have 2D alternatives.

### Stage 6: Manipulated Image Check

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

### Stage 7: Complaint Pack

Generate:
- Plain-language incident summary.
- Timeline.
- User-controlled redaction.
- Draft platform complaint.
- Draft cybercrime report.

Users must review and send everything themselves. VYRA must not submit complaints.

For morphed, sexual, or impersonating images, the project specification references a two-hour platform response requirement under India's IT Rules. Verify the exact official wording and applicability before displaying it as a legal claim. Do not apply it to unrelated content.

Provide:
- 1930.
- Emergency 112.
- cybercrime.gov.in.

### Stage 8: Demo and Validation

The fixed demonstration should show:
1. Three accounts escalating against one user.
2. VYRA identifying evidence-based links.
3. A potentially manipulated image being held.
4. Exporting an evidence pack.
5. A changed record failing verification.

Include a reset button.

Validate:
- Offline operation.
- 360px responsiveness.
- Keyboard accessibility.
- Reduced-motion support.
- Only the evidence-chain hash being sent to the server.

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
