interface OfflineBannerProps {
  isOnline: boolean;
  updateAvailable: boolean;
  onApplyUpdate: () => void;
}

/**
 * Compact, non-intrusive status strip rendered only when offline or when a
 * newer cached app version is waiting for explicit user-confirmed reload.
 * Uses only locked theme CSS variables.
 */
export function OfflineBanner({
  isOnline,
  updateAvailable,
  onApplyUpdate,
}: OfflineBannerProps) {
  if (isOnline && !updateAvailable) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        margin: '0 0 12px',
        padding: '10px 14px',
        borderRadius: '8px',
        border: '1px solid var(--line)',
        background: 'var(--surface)',
        color: 'var(--text)',
        fontSize: '14px',
        lineHeight: 1.45,
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '10px',
      }}
    >
      <div style={{ flex: '1 1 240px' }}>
        {!isOnline ? (
          <>
            <strong>You are offline.</strong> On-device checks, account linking,
            encrypted vault, export, and verification work offline. Live
            Telegram messages, server timestamping, and optional AI review
            require a connection.
          </>
        ) : (
          <>
            <strong>A newer version of VYRA is ready.</strong> Save any notes
            first, then reload when you are ready to switch safely.
          </>
        )}
      </div>
      {updateAvailable && (
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={onApplyUpdate}
        >
          Reload to update
        </button>
      )}
    </div>
  );
}
