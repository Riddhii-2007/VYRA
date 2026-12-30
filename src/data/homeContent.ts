export interface HomeFeatureTab {
  id: 'inbox' | 'case' | 'evidence' | 'protection';
  label: string;
  title: string;
  summary: string;
  points: string[];
  note: string;
  actionLabel: string;
}

export interface HomeFaqItem {
  id: string;
  question: string;
  answer: string;
}

export interface HomePrinciple {
  number: string;
  title: string;
  body: string;
}

export const HOME_PRINCIPLES: HomePrinciple[] = [
  {
    number: '01',
    title: 'Runs on your device',
    body: 'Detection, account linking, encryption, and evidence verification work locally in your browser — even with the internet off.',
  },
  {
    number: '02',
    title: 'Signals, not proof',
    body: 'Automated warnings highlight patterns and possible links between accounts as leads for you to review, never final accusations.',
  },
  {
    number: '03',
    title: 'Always your call',
    body: 'VYRA never sends messages, files complaints, or alters your saved records on its own. You decide what to keep and what to share.',
  },
];

export const HOME_FEATURE_TABS: HomeFeatureTab[] = [
  {
    id: 'inbox',
    label: 'Inbox',
    title: 'Read calmly, with harsh messages held back',
    summary:
      'Incoming messages are checked on-device with clear rules across English, Hinglish, and Telugu. Anything flagged as a threat or pressure waits behind Protected View until you choose to open it.',
    points: [
      'Private details like phone numbers, Aadhaar, PAN, UPI IDs, and addresses are masked by default.',
      'Releasing a held message asks for one calm confirmation, defaulting to keeping it hidden.',
      'Demo threads use fictional people and simulated scenarios.',
    ],
    note: 'Rule-based check active locally. VYRA cannot directly access WhatsApp or other private messaging apps.',
    actionLabel: 'Open inbox',
  },
  {
    id: 'case',
    label: 'Case',
    title: 'See separate accounts side by side',
    summary:
      'When repeated demands, similar phrasing, or shared attachments arrive from different handles close together, Case organizes them into one chronological timeline with a private note.',
    points: [
      'Desktop swimlane view and clean vertical timeline on mobile screens.',
      'Every suggested link states the exact reason it appeared and its strength.',
      'Add or remove messages anytime without losing track of what you chose to keep.',
    ],
    note: 'Account links are leads to inspect, not proof that one person runs multiple accounts.',
    actionLabel: 'Explore inbox first',
  },
  {
    id: 'evidence',
    label: 'Evidence',
    title: 'Keep records tamper-evident and separate',
    summary:
      'Each saved entry is appended to a SHA-256 hash chain with claimed message time separated from VYRA import time, encrypted with your vault passphrase using AES-GCM.',
    points: [
      'Removing a record appends a removal entry instead of quietly rewriting history.',
      'Device signing keys stay non-extractable inside your browser.',
      'Optional timestamp requests send only the latest chain hash — never message text or images.',
    ],
    note: 'Exported case packs are encrypted with a separate passphrase you choose.',
    actionLabel: 'Open inbox',
  },
  {
    id: 'protection',
    label: 'Protection',
    title: 'Quiet controls when you need space',
    summary:
      'A discreet floating Quick hide button sits at the bottom left of Inbox, Case, and Evidence, switching the screen to a plain notes view and masking revealed details immediately.',
    points: [
      'Auto-locks the local vault after inactivity and scrubs message text from page titles.',
      'Images never leave your device and are checked inside the browser before viewing.',
      'Includes a calm "What now?" helper with official helplines and user-reviewed report drafts.',
    ],
    note: 'No analytics, no telemetry, and no background uploads.',
    actionLabel: 'Open inbox',
  },
];

export const HOME_FAQ_ITEMS: HomeFaqItem[] = [
  {
    id: 'faq-whatsapp',
    question: 'Can VYRA read my private WhatsApp or Instagram chats?',
    answer:
      'No. A web app cannot directly access private conversations inside WhatsApp or other closed messaging apps, and VYRA never claims that it can. Right now this prototype includes fictional demo threads and manual message checking.',
  },
  {
    id: 'faq-privacy',
    question: 'Do my messages or images leave my device?',
    answer:
      'Images never leave your device. Message text stays on your device during normal use, encryption, linking, export, and verification. Optional cloud timestamping sends only the latest SHA-256 chain hash, and the optional AI review sends only redacted text you inspect and approve first.',
  },
  {
    id: 'faq-offline',
    question: 'Does VYRA work without an internet connection?',
    answer:
      'Yes. On-device rule checks, account linking, vault encryption, evidence export, and chain verification continue working offline. If a timestamp server cannot be reached, records are clearly marked "Not yet timestamped" so you can retry later.',
  },
  {
    id: 'faq-quick-hide',
    question: 'What happens if I press Quick hide?',
    answer:
      'The screen switches immediately to a plain Notes view, the browser tab title changes to "Notes", any revealed private details re-mask, and held messages return behind Protected View.',
  },
  {
    id: 'faq-accuracy',
    question: 'Are the warnings and account links guaranteed to be right?',
    answer:
      'No. Warnings and links are signals to help you spot patterns and stay organized, not legal proof or certainty. You can always review the reason behind every flag and decide what belongs in your case.',
  },
];

export interface HomeCapabilityRow {
  area: string;
  onDevice: string;
  optionalCloud: string;
  notes: string;
}

export const HOME_CAPABILITY_ROWS: HomeCapabilityRow[] = [
  {
    area: 'Message safety checks',
    onDevice: 'Yes (offline)',
    optionalCloud: 'No text sent',
    notes: 'English, Hinglish, and Telugu rules run locally.',
  },
  {
    area: 'Private detail masking',
    onDevice: 'Yes (offline)',
    optionalCloud: 'No text sent',
    notes: 'Masks phone, Aadhaar, PAN, UPI, card, OTP, and address.',
  },
  {
    area: 'Account linking',
    onDevice: 'Yes (offline)',
    optionalCloud: 'No text sent',
    notes: 'Leads based on wording, bursts, and image similarity.',
  },
  {
    area: 'Encrypted vault & chain',
    onDevice: 'Yes (offline)',
    optionalCloud: 'Hash only (optional)',
    notes: 'AES-GCM + SHA-256 chain; timestamp sends hash only.',
  },
  {
    area: 'AI case review',
    onDevice: 'Local redaction first',
    optionalCloud: 'Consented redacted text',
    notes: 'Handles replaced with Account A/B/C. Never images.',
  },
  {
    area: 'Private WhatsApp reading',
    onDevice: 'Not supported',
    optionalCloud: 'Not supported',
    notes: 'Web apps cannot read closed private messaging apps.',
  },
];

export const SUPPORT_CONTACTS = [
  {
    label: 'Cybercrime helpline (India)',
    value: '1930',
    note: 'National helpline for reporting online abuse and financial cybercrime.',
  },
  {
    label: 'Immediate emergency',
    value: '112',
    note: 'If you feel in physical danger right now.',
  },
  {
    label: 'Official portal',
    value: 'cybercrime.gov.in',
    note: 'Submit complaints directly when you are ready — VYRA never submits for you.',
  },
];
