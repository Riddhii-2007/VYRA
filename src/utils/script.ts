const INDIC_SCRIPT_REGEX = /[\u0900-\u097F\u0C00-\u0C7F]/;

/**
 * Returns true when text contains Devanagari (Hindi) or Telugu characters.
 * Dynamic headings with Indic scripts switch out of Newsreader into
 * Atkinson Hyperlegible + Noto Sans so stroke weights stay balanced.
 */
export function hasIndicScript(text: string): boolean {
  return INDIC_SCRIPT_REGEX.test(text);
}

/**
 * Returns the heading CSS class that avoids serif/sans stroke mismatch
 * when a dynamic h1 or h2 contains Devanagari or Telugu text.
 */
export function headingFontClass(text: string): string {
  return hasIndicScript(text) ? 'heading-sans-indic' : '';
}
