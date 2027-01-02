export type LanguageCode = 'en' | 'hi' | 'hinglish' | 'te' | 'mixed';

export type ScreenId = 'inbox' | 'case' | 'evidence';

export type ProvenanceLevel =
  | 'SIMULATED_CAPTURE'
  | 'IMPORTED_EXPORT'
  | 'USER_SUBMITTED';

export interface Account {
  id: string;
  handle: string;
  displayName: string;
  platform: string;
  /** User-supplied context label, never an automated risk verdict. */
  contextNote: string;
  createdAt: string;
  isSimulated: boolean;
  isSelf?: boolean;
  /** Optional explicit source label for live relay or imported chat accounts. */
  sourceLabel?: 'Live (test bot)' | 'Imported chat';
  /** Optional provenance classification preserved when saved to an encrypted case. */
  provenanceLevel?: ProvenanceLevel;
}

export interface MediaItem {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  placeholderLabel: string;
  description: string;
  createdAt: string;
  /** Populated in Stage 2 via SHA-256 over actual file bytes. */
  sha256: string | null;
  /** Populated in Stage 4 via perceptual hashing. */
  perceptualHash: string | null;
  /** Populated in Stage 6 via on-device image check. */
  manipulationResult: null;
  isSimulated: boolean;
}

export interface Message {
  id: string;
  accountId: string;
  threadId: string;
  direction: 'incoming' | 'outgoing';
  text: string;
  language: LanguageCode;
  /** Timestamp claimed by the source platform or message metadata. */
  claimedAt: string;
  /** Timestamp when VYRA imported the record on this device. */
  importedAt: string;
  mediaIds: string[];
  replyToId: string | null;
  /** Always 'not_analysed' in Stage 1. No preset risk or triage result. */
  analysisStatus: 'not_analysed';
  /** Stays null until Stage 3 detection runs on device. */
  triageAction: null;
  isSimulated: boolean;
  /** Optional explicit source label for live relay or imported chat messages. */
  sourceLabel?: 'Live (test bot)' | 'Imported chat';
  /** Optional provenance classification preserved in encrypted snapshots and chain entries. */
  provenanceLevel?: ProvenanceLevel;
}

export type IncidentStatus = 'open' | 'reviewing' | 'archived';

export interface Incident {
  id: string;
  title: string;
  summary: string;
  status: IncidentStatus;
  accountIds: string[];
  messageIds: string[];
  mediaIds: string[];
  openedAt: string;
  updatedAt: string;
  userNote: string;
  isSimulated: boolean;
}

export interface EvidenceRecord {
  id: string;
  incidentId: string;
  sourceType: 'message' | 'media';
  sourceId: string;
  claimedAt: string;
  importedAt: string;
  /** Empty until Stage 2 computes SHA-256 chain hashes. */
  recordHash: string | null;
  /** Empty until Stage 2 links each record to the previous hash. */
  previousHash: string | null;
  /** Map of mediaId to SHA-256 byte hash. Values stay null until Stage 2. */
  mediaHashes: Record<string, string | null>;
  /** Empty until Stage 2 verifies the hash chain. */
  verificationState: null;
  /** Empty until Stage 2 checks the optional server timestamp receipt. */
  timestampReceiptState: null;
  isSimulated: boolean;
  /** Optional provenance classification for this record. */
  provenanceLevel?: ProvenanceLevel;
}

export const LANGUAGE_LABELS: Record<LanguageCode, string> = {
  en: 'English',
  hi: 'Hindi',
  hinglish: 'Hinglish',
  te: 'Telugu',
  mixed: 'Mixed',
};
