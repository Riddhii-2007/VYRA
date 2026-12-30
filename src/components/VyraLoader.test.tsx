import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ButterflyLogo } from './ButterflyLogo';
import { VyraLoader } from './VyraLoader';

describe('ButterflyLogo and VyraLoader', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the editorial VYRA wordmark with engraved SVG mark', () => {
    const { container } = render(<ButterflyLogo />);
    expect(screen.getByText('VYRA')).toBeInTheDocument();
    const svg = container.querySelector('svg.vyra-mark--idle');
    expect(svg).toBeInTheDocument();
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelectorAll('.vyra-wing-fore')).toHaveLength(2);
    expect(container.querySelectorAll('.vyra-wing-hind')).toHaveLength(2);
  });

  it('renders inline loader with label and skeleton rules', () => {
    const { container } = render(
      <VyraLoader
        variant="inline"
        label="Loading local messages from this device."
        lines={['65%', '90%']}
      />
    );
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(
      screen.getByText('Loading local messages from this device.')
    ).toBeInTheDocument();
    expect(container.querySelector('svg.vyra-mark--loop')).toBeInTheDocument();
    expect(container.querySelectorAll('.loading-line')).toHaveLength(2);
  });

  it('exits screen loader once ready and minimum draw elapses', () => {
    vi.useFakeTimers();
    const onExited = vi.fn();
    render(
      <VyraLoader
        variant="screen"
        isReady
        label="Preparing your private space on this device"
        onExited={onExited}
      />
    );

    const status = screen.getByRole('status', { name: 'Loading VYRA' });
    expect(status).not.toHaveClass('is-exiting');

    act(() => {
      vi.advanceTimersByTime(950);
    });
    expect(status).toHaveClass('is-exiting');
    expect(onExited).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(420);
    });
    expect(onExited).toHaveBeenCalledTimes(1);
  });

  it('allows dismissing the screen loader immediately with Escape', () => {
    vi.useFakeTimers();
    const onExited = vi.fn();
    render(<VyraLoader variant="screen" isReady={false} onExited={onExited} />);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('status', { name: 'Loading VYRA' })).toHaveClass(
      'is-exiting'
    );

    act(() => {
      vi.advanceTimersByTime(420);
    });
    expect(onExited).toHaveBeenCalledTimes(1);
  });

  it('flies the loader emblem toward the hero logo target when present', () => {
    vi.useFakeTimers();
    const onExited = vi.fn();
    const target = document.createElement('div');
    target.setAttribute('data-hero-logo-target', 'true');
    target.getBoundingClientRect = () => ({
      left: 500,
      top: 120,
      width: 132,
      height: 102,
      right: 632,
      bottom: 222,
      x: 500,
      y: 120,
      toJSON: () => ({}),
    });
    document.body.appendChild(target);

    const { container } = render(
      <VyraLoader variant="screen" isReady onExited={onExited} />
    );
    const markEl = container.querySelector('.vyra-loader-mark-flight') as HTMLElement;
    markEl.getBoundingClientRect = () => ({
      left: 400,
      top: 300,
      width: 96,
      height: 74,
      right: 496,
      bottom: 374,
      x: 400,
      y: 300,
      toJSON: () => ({}),
    });

    act(() => {
      vi.advanceTimersByTime(950);
    });

    expect(screen.getByRole('status', { name: 'Loading VYRA' })).toHaveClass(
      'is-flying'
    );
    expect(markEl).toHaveClass('is-docking');
    expect(document.documentElement.dataset.vyraHeroDocking).toBe('true');

    act(() => {
      vi.advanceTimersByTime(720);
    });
    expect(onExited).toHaveBeenCalledTimes(1);
    expect(document.documentElement.dataset.vyraHeroDocking).toBeUndefined();
    target.remove();
  });
});
