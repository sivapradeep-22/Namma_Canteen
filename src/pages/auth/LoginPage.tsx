import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, ScopeNote } from '../../components';
import { useDocumentTitle } from '../../hooks';
import { useAppState } from '../../state';

export function LoginPage() {
  useDocumentTitle('Sign In');
  const navigate = useNavigate();
  const { demoAccounts, loginAsRole, loginDemo, loginWithGoogle, settings } = useAppState();

  const [email, setEmail] = useState('ananya.k@campus.edu');
  const [password, setPassword] = useState('Namma@1234');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const result = await loginDemo(email, password);
      if (!result.ok || !result.data) {
        setError(result.message);
        return;
      }
      navigate(`/${result.data.role}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setSubmitting(true);
    try {
      const result = await loginWithGoogle();
      if (!result.ok || !result.data) {
        setError(result.message);
        return;
      }
      navigate(`/${result.data.role}`);
    } finally {
      setSubmitting(false);
    }
  };

  const quickEnter = async (role: 'student' | 'staff' | 'admin', emailAddr: string) => {
    setError('');
    setSubmitting(true);
    try {
      const res = await loginAsRole(role, emailAddr);
      if (res.ok) {
        navigate(`/${role}`);
      } else {
        setError(res.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-md">
      <p className="text-xs font-medium text-brand">Track B · FR-H15</p>
      <h1 className="mt-1.5 font-display text-2xl font-bold text-ink sm:text-3xl">
        Sign in to Namma Canteen
      </h1>
      <p className="mt-1.5 text-sm text-ink-secondary">
        Sign in with your university email, Google account, or a seeded campus role below.
      </p>

      <ScopeNote track="track-b" className="mt-4">
        Authenticated via server-verified sessions and Firebase Auth against PostgreSQL. Seeded demo
        password is <span className="font-mono font-semibold">Namma@1234</span> and default card PIN
        is <span className="font-mono font-semibold">1234</span>.
      </ScopeNote>

      <form
        onSubmit={handleSubmit}
        className="mt-5 space-y-4 rounded-xl border border-line bg-surface p-6 shadow-card"
      >
        <div>
          <label htmlFor="login-email" className="block text-xs font-medium text-ink">
            University email
          </label>
          <input
            id="login-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1.5 min-h-10 w-full rounded-lg border border-line bg-canvas px-3 text-sm text-ink"
          />
        </div>

        <div>
          <label htmlFor="login-password" className="block text-xs font-medium text-ink">
            Password
          </label>
          <input
            id="login-password"
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1.5 min-h-10 w-full rounded-lg border border-line bg-canvas px-3 text-sm text-ink"
          />
        </div>

        {error && (
          <p role="alert" className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}

        <Button type="submit" size="lg" loading={submitting} className="w-full">
          Sign in with email
        </Button>

        <Button
          type="button"
          variant="outline"
          size="lg"
          disabled={submitting}
          onClick={() => void handleGoogleSignIn()}
          className="w-full"
        >
          Sign in with Google
        </Button>

        <p className="text-center text-xs text-ink-secondary">
          New student?{' '}
          <Link to="/register" className="font-medium text-action underline-offset-4 hover:underline">
            Register campus account
          </Link>
        </p>
      </form>

      {settings.demoMode && demoAccounts.length > 0 && (
        <section aria-label="Quick demo accounts" className="mt-6">
          <p className="text-xs font-medium text-ink-muted">Quick demo sign-in (Demo Mode active)</p>
          <div className="mt-2.5 divide-y divide-line rounded-xl border border-line bg-surface">
            {demoAccounts.map((acc) => (
              <button
                key={acc.id}
                type="button"
                disabled={submitting}
                onClick={() => void quickEnter(acc.role, acc.email)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm transition-colors hover:bg-canvas cursor-pointer disabled:opacity-50"
              >
                <div>
                  <p className="font-medium text-ink">{acc.name}</p>
                  <p className="text-xs text-ink-muted capitalize">
                    {acc.role} · {acc.email}
                  </p>
                </div>
                <span className="text-xs font-medium text-action">Enter</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
