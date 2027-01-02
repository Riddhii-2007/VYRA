import { describe, expect, it } from 'vitest';
import { mapTelegramMessageToDomain } from '../services/telegramClient';
import { detectMessageLanguage, formatLanguageLabel } from './languageDetect';

describe('detectMessageLanguage and provenance separation (P-B)', () => {
  it('identifies ordinary English messages including abbreviations and typos as en (never mixed)', () => {
    const englishSamples = [
      'hello',
      'Hii vyra working great',
      'why are u ignoring me send me ur address lets meet',
      "Are you alone tonight? Come to my room, I'll share the lab notes",
      "I told you I'm not interested. Stop messaging me.",
      'Pls send the assignment pdf b4 5pm thx',
      '   ',
      '!!! 12345',
    ];
    for (const text of englishSamples) {
      expect(detectMessageLanguage(text), text).toBe('en');
    }
    expect(formatLanguageLabel('en')).toBe('English');
  });

  it('identifies native Hindi, native Telugu, Hinglish, Romanized Telugu, and mixed code-switching', () => {
    expect(detectMessageLanguage('मुझे अपना पता बताना ठीक नहीं लगता।')).toBe('hi');
    expect(detectMessageLanguage('अभी रिप्लाई करो, मत जाओ।')).toBe('hi');

    expect(detectMessageLanguage('నాకు ఇష్టం లేదు, దయచేసి మెసేజ్ చేయొద్దు.')).toBe('te');
    expect(detectMessageLanguage('ఎప్పుడు కలుద్దాం?')).toBe('te');

    expect(detectMessageLanguage('Akele aao, kisi ko mat batana.')).toBe('hinglish');
    expect(detectMessageLanguage('Kal tera birthday surprise plan kar rahe hain.')).toBe('hinglish');
    expect(detectMessageLanguage('Ek secret baat hai, reply karo.')).toBe('hinglish');

    expect(detectMessageLanguage('Asabhya photo pampu ippude')).toBe('te');
    expect(detectMessageLanguage('Naaku ishtam ledu, message cheyaku.')).toBe('te');
    expect(detectMessageLanguage('Epudu kaluddam, intlo evaru leru.')).toBe('te');

    expect(
      detectMessageLanguage('Please check the updated schedule ఎప్పుడు కలుద్దాం today morning')
    ).toBe('mixed');
    expect(
      detectMessageLanguage('Please review the final project report मुझे अपना पता बताना ठीक नहीं लगता')
    ).toBe('mixed');
  });

  it('keeps Telegram message language separate from IMPORTED_EXPORT provenance', () => {
    const enMapped = mapTelegramMessageToDomain(
      {
        updateId: 1,
        messageId: 10,
        chatId: 9001,
        senderName: 'Test Sender',
        senderHandle: '@test_sender',
        claimedAt: '2027-01-02T17:00:00Z',
        text: 'Hii vyra working great',
        sourceLabel: 'Live (test bot)',
      },
      '2027-01-02T17:00:05Z'
    );
    expect(enMapped.message.language).toBe('en');
    expect(formatLanguageLabel(enMapped.message.language)).toBe('English');
    expect(enMapped.message.provenanceLevel).toBe('IMPORTED_EXPORT');
    expect(enMapped.message.sourceLabel).toBe('Live (test bot)');

    const teMapped = mapTelegramMessageToDomain(
      {
        updateId: 2,
        messageId: 11,
        chatId: 9001,
        senderName: 'Test Sender',
        senderHandle: '@test_sender',
        claimedAt: '2027-01-02T17:01:00Z',
        text: 'నాకు ఇష్టం లేదు.',
        sourceLabel: 'Live (test bot)',
      },
      '2027-01-02T17:01:05Z'
    );
    expect(teMapped.message.language).toBe('te');
    expect(teMapped.message.provenanceLevel).toBe('IMPORTED_EXPORT');
  });
});
