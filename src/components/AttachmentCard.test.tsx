import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { DEMO_INCIDENTS, DEMO_MEDIA, DEMO_MESSAGES } from '../data/demoData';
import { AttachmentCard } from './AttachmentCard';

describe('Fictional attachment placeholders (picture, video, audio)', () => {
  it('keeps the three fictional attachment messages outside the 10 default saved Case messages', () => {
    expect(DEMO_INCIDENTS[0]!.messageIds).toHaveLength(10);
    for (const id of ['msg-017', 'msg-018', 'msg-019']) {
      expect(DEMO_MESSAGES.some((m) => m.id === id)).toBe(true);
      expect(DEMO_INCIDENTS[0]!.messageIds).not.toContain(id);
    }
  });

  it('covers the fictional picture by default and opens simulated preview only on tap', async () => {
    const user = userEvent.setup();
    const pic = DEMO_MEDIA.find((m) => m.id === 'media-sim-pic-01')!;
    render(<AttachmentCard item={pic} />);

    expect(screen.getByText(/Simulated/i)).toBeInTheDocument();
    expect(
      screen.queryByText(/Simulated picture preview/i)
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open picture' }));
    expect(
      screen.getByText(/Simulated picture preview/i)
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cover picture' }));
    expect(
      screen.queryByText(/Simulated picture preview/i)
    ).not.toBeInTheDocument();
  });

  it('shows video and audio as static simulated cards with no playback or analysis', () => {
    const vid = DEMO_MEDIA.find((m) => m.id === 'media-sim-vid-01')!;
    const aud = DEMO_MEDIA.find((m) => m.id === 'media-sim-aud-01')!;
    const { container } = render(
      <div>
        <AttachmentCard item={vid} />
        <AttachmentCard item={aud} />
      </div>
    );

    expect(
      screen.getAllByText(/VYRA can't check this file yet/i)
    ).toHaveLength(2);
    expect(screen.getAllByText(/\(Simulated\)/i)).toHaveLength(2);
    expect(container.querySelector('video')).toBeNull();
    expect(container.querySelector('audio')).toBeNull();
  });
});
