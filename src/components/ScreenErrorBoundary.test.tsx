import { lazy, Suspense, useMemo, useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ScreenErrorBoundary } from './ScreenErrorBoundary';

function ThrowingComponent({ message }: { message: string }): never {
  throw new Error(message);
}

describe('ScreenErrorBoundary', () => {
  it('shows a calm VYRA error fallback for chunk failures without exposing stack traces', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const onBack = vi.fn();
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    try {
      render(
        <ScreenErrorBoundary
          resetKey="case:0"
          onRetry={onRetry}
          onBack={onBack}
        >
          <ThrowingComponent message="Failed to fetch dynamically imported module: https://example.local/CaseScreen.js" />
        </ScreenErrorBoundary>
      );

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Could not load this screen');
      expect(alert).toHaveTextContent(/offline and have not opened it before/i);
      expect(alert).not.toHaveTextContent('https://example.local');

      await user.click(screen.getByRole('button', { name: 'Back to inbox' }));
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('genuinely retries a rejected React.lazy import when the caller recreates the lazy component', async () => {
    const user = userEvent.setup();
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    let attempts = 0;
    const loadFlakyScreen = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('Failed to fetch dynamically imported module');
      }
      return {
        default: function RecoveredScreen() {
          return <h1>Recovered lazy screen</h1>;
        },
      };
    });

    function RetryHarness() {
      const [version, setVersion] = useState(0);
      const LazyView = useMemo(
        () => lazy(loadFlakyScreen),
        // Recreating `lazy()` on version bump mirrors App.tsx retry behaviour.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [version]
      );

      return (
        <ScreenErrorBoundary
          resetKey={`flaky:${version}`}
          onRetry={() => setVersion((v) => v + 1)}
        >
          <Suspense fallback={<p>Loading...</p>}>
            <LazyView />
          </Suspense>
        </ScreenErrorBoundary>
      );
    }

    try {
      render(<RetryHarness />);

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Could not load this screen'
      );
      expect(loadFlakyScreen).toHaveBeenCalledTimes(1);

      await user.click(screen.getByRole('button', { name: 'Try again' }));

      expect(
        await screen.findByRole('heading', {
          level: 1,
          name: 'Recovered lazy screen',
        })
      ).toBeInTheDocument();
      expect(loadFlakyScreen).toHaveBeenCalledTimes(2);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('clears the error state when resetKey changes during navigation', () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    try {
      const { rerender } = render(
        <ScreenErrorBoundary resetKey="graph:0" onRetry={vi.fn()}>
          <ThrowingComponent message="Unexpected render failure" />
        </ScreenErrorBoundary>
      );
      expect(screen.getByRole('alert')).toHaveTextContent(
        /unexpected error while loading/i
      );

      rerender(
        <ScreenErrorBoundary resetKey="inbox:0" onRetry={vi.fn()}>
          <h1>Healthy screen</h1>
        </ScreenErrorBoundary>
      );
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(
        screen.getByRole('heading', { level: 1, name: 'Healthy screen' })
      ).toBeInTheDocument();
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});
