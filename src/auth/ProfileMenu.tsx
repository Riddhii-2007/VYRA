import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';

interface ProfileMenuProps {
  user: User | null;
  onOpenInbox: () => void;
  onSignOut: () => Promise<void>;
}

function getInitials(user: User): string {
  const source = user.displayName?.trim() || user.email?.split('@')[0] || 'VY';
  const words = source.split(/\s+/).filter(Boolean);
  return words
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('') || 'VY';
}

export function ProfileMenu({ user, onOpenInbox, onSignOut }: ProfileMenuProps) {
  const [open, setOpen] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setImageFailed(false);
  }, [user?.photoURL]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const initials = useMemo(() => (user ? getInitials(user) : 'VY'), [user]);
  if (!user) return null;

  const displayName = user.displayName?.trim() || 'VYRA user';
  const email = user.email || 'Signed in';

  return (
    <div className="profile-menu" ref={containerRef}>
      <button
        type="button"
        className="profile-menu-trigger"
        aria-label={`Open profile menu for ${displayName}`}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => {
          setSignOutError(null);
          setOpen((current) => !current);
        }}
      >
        {user.photoURL && !imageFailed ? (
          <img
            src={user.photoURL}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
          />
        ) : (
          <span aria-hidden="true">{initials}</span>
        )}
      </button>

      {open && (
        <div className="profile-menu-panel" role="menu" aria-label="Profile actions">
          <div className="profile-menu-summary">
            <strong>{displayName}</strong>
            <span>{email}</span>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenInbox();
            }}
          >
            Go to inbox
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={signingOut}
            onClick={() => {
              setSigningOut(true);
              setSignOutError(null);
              void onSignOut()
                .then(() => setOpen(false))
                .catch(() => setSignOutError('Could not sign out. Please try again.'))
                .finally(() => setSigningOut(false));
            }}
          >
            {signingOut ? 'Signing out...' : 'Sign out'}
          </button>
          {signOutError && <p className="profile-menu-error" role="alert">{signOutError}</p>}
        </div>
      )}
    </div>
  );
}
