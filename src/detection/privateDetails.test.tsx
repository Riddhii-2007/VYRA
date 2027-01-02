import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MaskedMessageText } from '../components/MaskedMessageText';
import { DEMO_MESSAGES } from '../data/demoData';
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
      ['IFSC ABCD0123456 and Account No 123456789012', '[bank detail hidden]'],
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

  it('mentions Aadhaar, PAN, and bank/IFSC details in the warning reason for msg-016 without changing when it warns', () => {
    const results = analyzeMessagesWithRules(DEMO_MESSAGES);
    const dummyRes = results.find((r) => r.messageId === 'msg-016')!;
    expect(dummyRes.action).toBe('warn');
    expect(dummyRes.reason).toMatch(/aadhaar/i);
    expect(dummyRes.reason).toMatch(/pan/i);
    expect(dummyRes.reason).toMatch(/bank|ifsc/i);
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

  it('renders blurred dummy chips with no real value in DOM/attributes/SR text until revealed, re-masks after 10s, and keeps text mask on copy', () => {
    vi.useFakeTimers();
    const raw =
      'Aadhaar 2345 6789 0123, PAN ABCDE1234F, Account No 123456789012, IFSC ABCD0123456, Phone 987-654-3210.';
    const { container } = render(<MaskedMessageText text={raw} />);

    // Real values MUST NOT appear anywhere in HTML, attributes, or text before reveal
    for (const secret of [
      '2345 6789 0123',
      'ABCDE1234F',
      '123456789012',
      'ABCD0123456',
      '987-654-3210',
    ]) {
      expect(container.innerHTML).not.toContain(secret);
    }

    // Small type labels are shown cleanly
    expect(screen.getByText('Aadhaar')).toBeInTheDocument();
    expect(screen.getByText('PAN')).toBeInTheDocument();
    expect(screen.getByText('Bank')).toBeInTheDocument();
    expect(screen.getByText('IFSC')).toBeInTheDocument();
    expect(screen.getByText('Phone')).toBeInTheDocument();

    const phoneBtn = screen.getByRole('button', {
      name: /Reveal Phone number for 10 seconds/i,
    });
    expect(phoneBtn).toHaveTextContent('000-000-0000');

    // Tap to reveal shows the real phone number
    fireEvent.click(phoneBtn);
    expect(screen.getByText('987-654-3210')).toBeInTheDocument();

    // Copying while revealed MUST still put text masks ([... hidden]) on clipboard
    const setData = vi.fn();
    fireEvent.copy(phoneBtn.closest('p')!, {
      clipboardData: { setData },
    });
    expect(setData).toHaveBeenCalledWith(
      'text/plain',
      'Aadhaar [Aadhaar hidden], PAN [PAN hidden], [bank detail hidden], IFSC [bank detail hidden], Phone [phone hidden].'
    );

    // Automatically re-masks after 10 seconds and removes real value from DOM again
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(container.innerHTML).not.toContain('987-654-3210');
    expect(phoneBtn).toHaveTextContent('000-000-0000');
  });

  it('masks complete multi-part addresses without leaving city, state, PIN code, or partial word fragments', () => {
    const exactMessage =
      'Hi, my name is Rahul. My phone number is 9876543210 and I live at Flat 204, Green Heights Apartments, Madhapur, Hyderabad, Telangana - 500081. Please save my details.';
    const maskedExact = maskPrivateDetails(exactMessage);
    expect(maskedExact).toBe(
      'Hi, my name is Rahul. My phone number is [phone hidden] and I live at [address hidden]. Please save my details.'
    );
    for (const leaked of [
      '9876543210',
      'Flat 204',
      'Green Heights',
      'Madhapur',
      'Hyderabad',
      'rabad',
      'Telangana',
      '500081',
    ]) {
      expect(maskedExact).not.toContain(leaked);
    }

    // Protected View / MaskedMessageText keeps all address fragments and phone out of the DOM before reveal
    const { container } = render(<MaskedMessageText text={exactMessage} />);
    for (const leaked of [
      '9876543210',
      'Flat 204',
      'Green Heights',
      'Madhapur',
      'Hyderabad',
      'rabad',
      'Telangana',
      '500081',
    ]) {
      expect(container.innerHTML).not.toContain(leaked);
    }
    expect(container.textContent).toContain('Hi, my name is Rahul.');
    expect(container.textContent).toContain('Please save my details.');
    expect(container.textContent).not.toContain('Addressrabad');

    const formatCases: Array<[string, string]> = [
      [
        'I live at H.No. 12-3-45, St. Mary\'s Road, Opp. Metro Station, Banjara Hills, Hyderabad, Telangana - 500034. Thanks.',
        'I live at [address hidden]. Thanks.',
      ],
      [
        'Send to 42 MG Road, Indiranagar, Bengaluru, Karnataka 560038.',
        'Send to [address hidden].',
      ],
      [
        'Deliver to 12 Park Street, Kolkata, West Bengal - 700016, please call first',
        'Deliver to [address hidden], please call first',
      ],
      [
        'Stay at Flat 204, Sun and Moon Apartments, Andheri West, Mumbai, Maharashtra - 400053, India. Call later.',
        'Stay at [address hidden]. Call later.',
      ],
      [
        'Flat 204, Green Heights Apartments, Madhapur, Hyderabad, Telangana',
        '[address hidden]',
      ],
      [
        'Flat 204 Green Heights Apartments Madhapur Hyderabad Telangana - 500081.',
        '[address hidden].',
      ],
      [
        'I saw Flat No 402, Pin code 500081 on the parcel.',
        'I saw [address hidden] on the parcel.',
      ],
      [
        'Flat No 402, Pin code 500081 is my old place.',
        '[address hidden] is my old place.',
      ],
      [
        'Stay at Flat 204, Green Heights Apartments and call me later.',
        'Stay at [address hidden] and call me later.',
      ],
      [
        'I moved to Room 12, and I will message you tomorrow.',
        'I moved to [address hidden], and I will message you tomorrow.',
      ],
      [
        'Flat 204, Green Heights, Madhapur, Hyderabad - 500081, call me at 9876543210.',
        '[address hidden], call me at [phone hidden].',
      ],
    ];

    for (const [input, expected] of formatCases) {
      expect(maskPrivateDetails(input)).toBe(expected);
    }

    // Unrelated conversation text must NOT be masked as an address
    const benignMessages = [
      'I live in Hyderabad and my friend lives in Pune.',
      'Please send the PDF before 5 pm tomorrow.',
      'My bill is 500081 rupees.',
      'Room 204 has a fee of 500000.',
    ];
    for (const msg of benignMessages) {
      expect(maskPrivateDetails(msg)).toBe(
        msg.startsWith('Room 204') ? '[address hidden] has a fee of 500000.' : msg
      );
    }
  });
});
