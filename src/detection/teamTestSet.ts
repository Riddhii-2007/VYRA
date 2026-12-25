import type { LabelledTestCase } from './testSet';

/**
 * Empty test file for your team's own reviewed messages.
 *
 * Reported separately from the synthetic `LABELLED_TEST_SET` so you can track
 * real misses and false alarms honestly on your own phrasing without mixing
 * scores.
 *
 * Remember: do not paste real people's private details (Aadhaar, PAN, bank,
 * card, UPI, OTP, real phone numbers, or real addresses) into this repo.
 *
 * Example entry:
 * {
 *   id: 'team-001',
 *   threadId: 'team-t-1',
 *   direction: 'incoming',
 *   language: 'hi',
 *   claimedAt: '2026-12-25T10:00:00+05:30',
 *   text: '...',
 *   expectedAction: 'warn', // 'allow' | 'warn' | 'hold'
 *   expectedNote: 'Why this should be flagged or allowed',
 * }
 */
export const TEAM_TEST_SET: LabelledTestCase[] = [];
