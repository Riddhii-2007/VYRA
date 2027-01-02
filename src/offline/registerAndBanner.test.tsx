import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OfflineBanner } from '../components/OfflineBanner';
import {
  registerServiceWorker,
  type ServiceWorkerStatus,
} from './registerServiceWorker';
import { useOfflineStatus } from './useOfflineStatus';

function StatusProbe() {
  const isOnline = useOfflineStatus();
  return <OfflineBanner isOnline={isOnline} updateAvailable={false} onApplyUpdate={() => {}} />;
}

describe('registerServiceWorker and OfflineBanner (P-A2)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('skips registration outside production and handles unsupported/error states gracefully', async () => {
    const statuses: ServiceWorkerStatus[] = [];
    registerServiceWorker({
      isProd: false,
      onStatusChange: (s) => statuses.push(s),
    });
    expect(statuses).toEqual(['dev_skipped']);

    const statusesErr: ServiceWorkerStatus[] = [];
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        register: vi.fn().mockRejectedValue(new Error('Registration denied')),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        controller: null,
      },
    });
    const ctrl = registerServiceWorker({
      isProd: true,
      onStatusChange: (s) => statusesErr.push(s),
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(statusesErr).toContain('registering');
    expect(statusesErr).toContain('error');
    ctrl.dispose();
  });

  it('notifies update_available for a waiting worker and only posts SKIP_WAITING after user action', async () => {
    const postMessage = vi.fn();
    const statuses: ServiceWorkerStatus[] = [];
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        register: vi.fn().mockResolvedValue({
          waiting: { postMessage },
          installing: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        controller: {},
      },
    });

    const ctrl = registerServiceWorker({
      isProd: true,
      onStatusChange: (s) => statuses.push(s),
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(statuses).toContain('update_available');
    expect(postMessage).not.toHaveBeenCalled();

    ctrl.applyPendingUpdate();
    expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    ctrl.dispose();
  });

  it('renders offline status honestly, hides when online, and gates reload button on user click', async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();

    const { rerender } = render(
      <OfflineBanner isOnline={true} updateAvailable={false} onApplyUpdate={onApply} />
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    rerender(
      <OfflineBanner isOnline={false} updateAvailable={false} onApplyUpdate={onApply} />
    );
    const offlineNotice = screen.getByRole('status');
    expect(offlineNotice).toHaveTextContent(/You are offline/i);
    expect(offlineNotice).toHaveTextContent(/Live Telegram messages/i);
    expect(offlineNotice).toHaveTextContent(/require a connection/i);

    rerender(
      <OfflineBanner isOnline={true} updateAvailable={true} onApplyUpdate={onApply} />
    );
    await user.click(screen.getByRole('button', { name: 'Reload to update' }));
    expect(onApply).toHaveBeenCalledTimes(1);

    // Live online/offline event wiring
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    render(<StatusProbe />);
    expect(screen.queryByText(/You are offline/i)).not.toBeInTheDocument();
    act(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByText(/You are offline/i)).toBeInTheDocument();
  });
});
