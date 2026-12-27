import { useState, type FormEvent } from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import { firebaseAuth } from './firebase';

type AuthMode = 'sign-in' | 'sign-up';

interface AuthScreenProps {
  initialMode?: AuthMode;
}

function describeAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String(error.code)
      : '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'The email or password is not correct.';
    case 'auth/email-already-in-use':
      return 'An account already exists for this email.';
    case 'auth/weak-password':
      return 'Use a password with at least six characters.';
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Wait a little and try again.';
    case 'auth/popup-closed-by-user':
      return 'The Google sign-in window was closed before sign-in completed.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google sign-in window. Allow pop-ups and try again.';
    default:
      return 'We could not complete that request. Please try again.';
  }
}

export function AuthScreen({ initialMode = 'sign-in' }: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!firebaseAuth) {
      setError('Firebase Authentication is not configured for this build.');
      return;
    }
    if (mode === 'sign-up' && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      if (mode === 'sign-up') {
        await createUserWithEmailAndPassword(firebaseAuth, email, password);
      } else {
        await signInWithEmailAndPassword(firebaseAuth, email, password);
      }
    } catch (authError) {
      setError(describeAuthError(authError));
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogleSignIn() {
    if (!firebaseAuth) {
      setError('Firebase Authentication is not configured for this build.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await signInWithPopup(firebaseAuth, new GoogleAuthProvider());
    } catch (authError) {
      setError(describeAuthError(authError));
    } finally {
      setBusy(false);
    }
  }

  const isSignUp = mode === 'sign-up';

  return (
    <main className="auth-screen" aria-labelledby="auth-title">
      <section className="auth-card">
        <div className="auth-wordmark" aria-label="VYRA">VYRA</div>
        <p className="auth-kicker">Private case workspace</p>
        <h1 id="auth-title">{isSignUp ? 'Create your account' : 'Welcome back'}</h1>
        <p className="auth-intro">
          Your account protects access to VYRA. Evidence remains on this device unless
          you explicitly choose a consented review.
        </p>

        <form onSubmit={handleSubmit} className="auth-form">
          <label htmlFor="auth-email">Email address</label>
          <input
            id="auth-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />

          <label htmlFor="auth-password">Password</label>
          <input
            id="auth-password"
            type="password"
            autoComplete={isSignUp ? 'new-password' : 'current-password'}
            minLength={6}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />

          {isSignUp && (
            <>
              <label htmlFor="auth-confirm-password">Confirm password</label>
              <input
                id="auth-confirm-password"
                type="password"
                autoComplete="new-password"
                minLength={6}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
              />
            </>
          )}

          {error && <p className="auth-error" role="alert">{error}</p>}

          <button type="submit" className="btn btn-primary auth-submit" disabled={busy}>
            {busy ? 'Please wait...' : isSignUp ? 'Create account' : 'Sign in'}
          </button>
        </form>

        <div className="auth-divider" aria-hidden="true">
          <span />
          <span>or</span>
          <span />
        </div>

        <button
          type="button"
          className="btn btn-quiet auth-google"
          onClick={() => void handleGoogleSignIn()}
          disabled={busy}
        >
          Continue with Google
        </button>

        <p className="auth-switch">
          {isSignUp ? 'Already have an account?' : 'New to VYRA?'}{' '}
          <button
            type="button"
            className="btn btn-text"
            onClick={() => {
              setError(null);
              setMode(isSignUp ? 'sign-in' : 'sign-up');
            }}
          >
            {isSignUp ? 'Sign in' : 'Create an account'}
          </button>
        </p>
      </section>
    </main>
  );
}

export function AuthLoadingScreen() {
  return (
    <main className="auth-screen" aria-busy="true" aria-label="Loading VYRA">
      <section className="auth-card auth-loading-card">
        <div className="auth-wordmark" aria-label="VYRA">VYRA</div>
        <p>Checking your account...</p>
      </section>
    </main>
  );
}
