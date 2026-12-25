import { describe, expect, it } from 'vitest';
import { getIntroMessages } from './introMessages';

describe('introMessages', () => {
  it('derives the exact 10 ordered incident messages from demo data', () => {
    const items = getIntroMessages();
    expect(items).toHaveLength(10);
    expect(items[0]!.who).toBe('Rohan V');
    expect(items[1]!.self).toBe(true);
    expect(items[1]!.who).toBe('Meera (you)');
    expect(items[3]!.img).toBe(true);
    expect(items[5]!.img).toBe(true);
    expect(items[7]!.who).toBe('Kiran 88');
    expect(items[9]!.who).toBe('Rohan V');

    // Sorted chronologically
    for (let i = 1; i < items.length; i++) {
      expect(items[i]!.t).toBeGreaterThanOrEqual(items[i - 1]!.t);
    }
  });
});
