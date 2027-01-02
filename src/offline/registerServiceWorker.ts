/**
 * Production-only Service Worker registration and user-controlled update flow.
 * Never registers in dev/test, never throws into startup, and never forces a
 * mid-session reload without explicit user confirmation.
 */

export type ServiceWorkerStatus =
  | 'unsupported'
  | 'dev_skipped'
  | 'registering'
  | 'ready'
  | 'update_available'
  | 'error';

export interface ServiceWorkerController {
  applyPendingUpdate: () => void;
  dispose: () => void;
}

export interface RegisterSwOptions {
  isProd?: boolean;
  swUrl?: string;
  onStatusChange?: (status: ServiceWorkerStatus) => void;
}

export function registerServiceWorker(
  options: RegisterSwOptions = {}
): ServiceWorkerController {
  const isProd = options.isProd ?? Boolean(import.meta.env.PROD);
  const swUrl = options.swUrl ?? '/sw.js';
  const emit = options.onStatusChange ?? (() => {});

  if (!isProd) {
    emit('dev_skipped');
    return { applyPendingUpdate: () => {}, dispose: () => {} };
  }

  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    emit('unsupported');
    return { applyPendingUpdate: () => {}, dispose: () => {} };
  }

  let disposed = false;
  let waitingWorker: ServiceWorker | null = null;
  let userRequestedReload = false;
  let registrationRef: ServiceWorkerRegistration | null = null;

  const notifyWaiting = (worker: ServiceWorker | null) => {
    if (!disposed && worker) {
      waitingWorker = worker;
      emit('update_available');
    }
  };

  const handleUpdateFound = () => {
    const installing = registrationRef?.installing;
    if (!installing) {
      return;
    }
    installing.addEventListener('statechange', () => {
      if (
        installing.state === 'installed' &&
        navigator.serviceWorker.controller
      ) {
        notifyWaiting(installing);
      } else if (installing.state === 'activated' && !disposed && !waitingWorker) {
        emit('ready');
      }
    });
  };

  const handleControllerChange = () => {
    if (userRequestedReload && !disposed && typeof window !== 'undefined') {
      userRequestedReload = false;
      window.location.reload();
    }
  };

  navigator.serviceWorker.addEventListener(
    'controllerchange',
    handleControllerChange
  );

  emit('registering');

  void navigator.serviceWorker
    .register(swUrl, { scope: '/', updateViaCache: 'none' })
    .then((reg) => {
      if (disposed) {
        return;
      }
      registrationRef = reg;
      if (reg.waiting && navigator.serviceWorker.controller) {
        notifyWaiting(reg.waiting);
      } else {
        emit('ready');
      }
      reg.addEventListener('updatefound', handleUpdateFound);
    })
    .catch(() => {
      if (!disposed) {
        emit('error');
      }
    });

  return {
    applyPendingUpdate() {
      if (!waitingWorker) {
        return;
      }
      userRequestedReload = true;
      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    },
    dispose() {
      disposed = true;
      registrationRef?.removeEventListener('updatefound', handleUpdateFound);
      navigator.serviceWorker.removeEventListener(
        'controllerchange',
        handleControllerChange
      );
    },
  };
}
