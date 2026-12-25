import { DEMO_ACCOUNTS, DEMO_INCIDENTS, DEMO_MESSAGES } from './demoData';

export interface IntroMessageItem {
  who: string;
  text: string;
  t: number;
  img: boolean;
  self: boolean;
}

/**
 * Reads the locked intro's message sequence directly from our demo data files
 * instead of hardcoding a duplicate copy.
 */
export function getIntroMessages(): IntroMessageItem[] {
  const accountById = new Map(DEMO_ACCOUNTS.map((acc) => [acc.id, acc]));
  const incident = DEMO_INCIDENTS[0];
  if (!incident) {
    return [];
  }
  const messageById = new Map(DEMO_MESSAGES.map((msg) => [msg.id, msg]));

  return incident.messageIds
    .map((id): IntroMessageItem | null => {
      const msg = messageById.get(id);
      if (!msg) {
        return null;
      }
      const account = accountById.get(msg.accountId);
      return {
        who: account?.displayName ?? msg.accountId,
        text: msg.text,
        t: Date.parse(msg.claimedAt),
        img: msg.mediaIds.length > 0,
        self: msg.direction === 'outgoing',
      };
    })
    .filter((item): item is IntroMessageItem => item !== null)
    .sort((a, b) => a.t - b.t);
}
