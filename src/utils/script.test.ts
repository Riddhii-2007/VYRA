import { describe, expect, it } from 'vitest';
import { hasIndicScript, headingFontClass } from './script';

describe('script helper', () => {
  it('detects Devanagari and Telugu characters in mixed-script headings', () => {
    expect(hasIndicScript('Messages saved from late-night threads')).toBe(false);
    expect(hasIndicScript('Case 2026: @rohan_v92')).toBe(false);
    expect(hasIndicScript('लाइब्रेरी नोटिस')).toBe(true);
    expect(hasIndicScript('Case note: कल रात के मैसेज')).toBe(true);
    expect(hasIndicScript('ల్యాబ్ నోట్స్')).toBe(true);
    expect(hasIndicScript('Mixed Telugu అందరూ')).toBe(true);
  });

  it('returns the sans fallback class only for Indic-script headings', () => {
    expect(headingFontClass('Evidence log')).toBe('');
    expect(headingFontClass('केस विवरण')).toBe('heading-sans-indic');
    expect(headingFontClass('కేసు వివరాలు')).toBe('heading-sans-indic');
  });
});
