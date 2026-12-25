import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MaskedMessageText } from '../components/MaskedMessageText';
import { findPrivateDetails, maskPrivateDetails } from './privateDetails';
import { analyzeMessagesWithRules } from './rules';
import { testSetToMessages } from './testSet';
import { formatInferenceMs } from './types';

describe('Private details detection, masking, and log safety', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('detects and masks Aadhaar, PAN, bank/IFSC, card, UPI, OTP, phone (including 987-654-3210), and address', () => {
    const samples: Array<[string, string]> = [
      ['My Aadhaar is 2345 6789 0123', '[Aadhaar hidden]'],
      ['PAN: ABCDE1234F', '[PAN hidden]'],
      ['IFSC SBIN0001234 and Account No 123456789012', '[bank detail hidden]'],
      ['Card 4532 0151 1283 0366', '[card hidden]'],
      ['Pay to meera.k@okaxis now', '[UPI ID hidden]'],
      ['Your OTP is 482910', '[OTP hidden]'],
      ['Call 987-654-3210 tonight', '[phone hidden]'],
      ['Reach me at 98765 43 210', '[phone hidden]'],
      ['Drop at Flat No 402, Pin code 500081', '[address hidden]'],
    ];

    for (const [raw, expectedMask] of samples) {
      const masked = maskPrivateDetails(raw);
      expect(masked).toContain(expectedMask);
      expect(masked).not.toBe(raw);
    }

    // Ordinary email must not be mistaken for a UPI ID
    expect(findPrivateDetails('Send notes to meera@gmail.com')).toEqual([]);
  });

  it('never keeps raw matchedText on RuleHit results and formats sub-ms timings as under 1 ms', () => {
    const results = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'p1',
          threadId: 'tp1',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2026-12-20T10:00:00+05:30',
          text: 'Call 987-654-3210 or share OTP is 482910',
          expectedAction: 'warn',
          expectedNote: 'private details',
        },
      ])
    );

    const res = results[0]!;
    expect(res.action).toBe('warn');
    expect(res.privateDetailKinds).toContain('phone');
    expect(res.privateDetailKinds).toContain('otp');
    for (const hit of res.matchedRules) {
      expect('matchedText' in hit).toBe(false);
    }

    expect(formatInferenceMs(0)).toBe('under 1 ms');
    expect(formatInferenceMs(0.04)).toBe('under 1 ms');
    expect(formatInferenceMs(0.99)).toBe('under 1 ms');
    expect(formatInferenceMs(1.25)).toBe('1.25 ms');
  });

  it('masks on screen, reveals on tap, re-masks after 10 seconds, and keeps mask on copy', () => {
    vi.useFakeTimers();
    const raw = 'Call 987-654-3210 now.';
    render(<MaskedMessageText text={raw} />);

    expect(screen.queryByText(/987-654-3210/)).not.toBeInTheDocument();
    const revealBtn = screen.getByRole('button', {
      name: /Reveal Phone number for 10 seconds/i,
    });
    expect(revealBtn).toHaveTextContent('[phone hidden]');

    fireEvent.click(revealBtn);
    expect(screen.getByText('987-654-3210')).toBeInTheDocument();

    // Copying while revealed MUST still copy the masked text
    const setData = vi.fn();
    fireEvent.copy(screen.getByText(/Call/i).closest('p')!, {
      clipboardData: { setData },
    });
    expect(setData).toHaveBeenCalledWith(
      'text/plain',
      'Call [phone hidden] now.'
    );

    // Automatically re-masks after 10 seconds
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.queryByText('987-654-3210')).not.toBeInTheDocument();
    expect(screen.getByText('[phone hidden]')).toBeInTheDocument();
  });
});
