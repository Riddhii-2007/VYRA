import { describe, expect, it } from 'vitest';
import {
  computeFuzzyWordingSimilarity,
  extractContentTokens,
  normalizeTextForSimilarity,
} from './textSimilarity';

describe('textSimilarity', () => {
  it('normalizes contractions, punctuation, and concept synonyms without stripping Unicode scripts', () => {
    expect(normalizeTextForSimilarity("You can't avoid me!")).toBe(
      'you cannot avoid me'
    );
    expect(normalizeTextForSimilarity('ఇంటి అడ్రస్ పంపు!')).toBe(
      'ఇంటి అడ్రస్ పంపు'
    );
    expect(normalizeTextForSimilarity('अपना नंबर भेजो।')).toBe(
      'अपना नंबर भेजो'
    );

    expect(extractContentTokens("I know your college. You can't hide from me.")).toEqual([
      'know',
      'place_study',
      'cannot',
      'verb_evade',
    ]);
  });

  it('scores paraphrased location intimidation strongly and rejects benign unrelated pairs', () => {
    const match = computeFuzzyWordingSimilarity(
      "I know where you study. You can't avoid me.",
      "I know your college. You can't hide from me."
    );
    expect(match).not.toBeNull();
    expect(match!.sharedTokenCount).toBe(4);
    expect(match!.score).toBeGreaterThanOrEqual(0.8);

    // Benign unrelated messages -> null
    expect(
      computeFuzzyWordingSimilarity(
        'Morning update done.',
        'Good evening everyone.'
      )
    ).toBeNull();
    expect(
      computeFuzzyWordingSimilarity(
        'Oh cool, I know your college!',
        'I know where you study.'
      )
    ).toBeNull(); // only 2 shared content tokens
    expect(
      computeFuzzyWordingSimilarity(
        'Everyone in the group will see your edited photo.',
        'I know where you live.'
      )
    ).toBeNull();
  });
});
