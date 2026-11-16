import { useState } from 'react';
import type { FormEvent } from 'react';
import { X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { FIELD_LIMITS } from '../types/evently';

type AuthMode = 'login' | 'register' | 'reset';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function mapAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : 'Authentication failed.';
  if (code === 'auth/operation-not-allowed') {
    return 'Email/Password sign-in is not yet enabled in Firebase Console (Authentication → Sign-in method → Enable Email/Password).';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Invalid email address or password.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account with this email already exists.';
  }
  if (code === 'auth/weak-password') {
    return 'Password must be at least 6 characters long.';
  }
  return msg;
}

export function AuthModal({ isOpen, onClose }: AuthModalProps) {
  const { login, register, resetPassword } = useAuth();
  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [organization, setOrganization] = useState('');
  const [role, setRole] = useState<'ATTENDEE' | 'ORGANIZER'>('ATTENDEE');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!isOpen) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);

    try {
      if (mode === 'login') {
        await login(email, password);
        onClose();
      } else if (mode === 'register') {
        if (name.trim().length < 2) {
          throw new Error('Full name must be at least 2 characters.');
        }
        await register({ name, email, password, role, phone, organization });
        setNotice('Account created. A verification email has been sent to your inbox.');
        setTimeout(() => onClose(), 900);
      } else {
        await resetPassword(email);
        setNotice('Password reset instructions have been sent to your email.');
      }
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="max-h-[90vh] overflow-y-auto w-full max-w-md border border-white/30 bg-[#111111] p-8">
        <div className="flex items-start justify-between gap-4 border-b border-white/15 pb-5">
          <div>
            <p className="text-[11px] font-semibold tracking-[0.2em] text-white/60 uppercase">
              Authorized Access
            </p>
            <h2 id="auth-modal-title" className="font-display mt-1 text-3xl font-bold text-white">
              {mode === 'login' && 'Sign In'}
              {mode === 'register' && 'Create Account'}
              {mode === 'reset' && 'Reset Password'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication modal"
            className="p-2 text-white/70 hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Mode switch tabs */}
        <div className="mt-5 grid grid-cols-3 border border-white/20 bg-black">
          {(['login', 'register', 'reset'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                setMode(tab);
                setError(null);
                setNotice(null);
              }}
              className={`py-2.5 text-xs font-semibold tracking-wider uppercase transition-colors cursor-pointer ${
                mode === tab ? 'bg-white text-black' : 'text-white/70 hover:text-white'
              }`}
            >
              {tab === 'login' ? 'Sign In' : tab === 'register' ? 'Register' : 'Reset'}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {mode === 'register' && (
            <>
              <div>
                <label className="block text-xs font-semibold tracking-wider text-white/75 uppercase mb-1.5">
                  Account Role
                </label>
                <div className="grid grid-cols-2 gap-3">
                  {(['ATTENDEE', 'ORGANIZER'] as const).map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => setRole(option)}
                      className={`border py-3 text-xs font-semibold tracking-wider uppercase transition-colors cursor-pointer ${
                        role === option
                          ? 'border-white bg-white text-black'
                          : 'border-white/25 bg-black text-white/75 hover:border-white/60'
                      }`}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="auth-name" className="block text-xs font-semibold tracking-wider text-white/75 uppercase mb-1.5">
                  Full Name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.NAME_MAX}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Anuj Kumar"
                  className="w-full border border-white/25 bg-black px-4 py-3 text-sm text-white placeholder:text-white/35 focus:border-white focus:outline-none"
                />
              </div>
            </>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-semibold tracking-wider text-white/75 uppercase mb-1.5">
              Email Address
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.com"
              className="w-full border border-white/25 bg-black px-4 py-3 text-sm text-white placeholder:text-white/35 focus:border-white focus:outline-none"
            />
          </div>

          {mode !== 'reset' && (
            <div>
              <label htmlFor="auth-password" className="block text-xs font-semibold tracking-wider text-white/75 uppercase mb-1.5">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full border border-white/25 bg-black px-4 py-3 text-sm text-white placeholder:text-white/35 focus:border-white focus:outline-none"
              />
            </div>
          )}

          {mode === 'register' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="auth-phone" className="block text-xs font-semibold tracking-wider text-white/75 uppercase mb-1.5">
                  Phone (Optional)
                </label>
                <input
                  id="auth-phone"
                  type="tel"
                  maxLength={FIELD_LIMITS.PHONE_MAX}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98..."
                  className="w-full border border-white/25 bg-black px-4 py-3 text-sm text-white placeholder:text-white/35 focus:border-white focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="auth-org" className="block text-xs font-semibold tracking-wider text-white/75 uppercase mb-1.5">
                  Organization (Optional)
                </label>
                <input
                  id="auth-org"
                  type="text"
                  maxLength={FIELD_LIMITS.ORG_MAX}
                  value={organization}
                  onChange={(e) => setOrganization(e.target.value)}
                  placeholder="Studio / Company"
                  className="w-full border border-white/25 bg-black px-4 py-3 text-sm text-white placeholder:text-white/35 focus:border-white focus:outline-none"
                />
              </div>
            </div>
          )}

          {error && (
            <div className="border border-[#E5484D] bg-black px-4 py-3 text-xs text-[#E5484D]" role="alert">
              {error}
            </div>
          )}

          {notice && (
            <div className="border border-white/40 bg-black px-4 py-3 text-xs text-white" role="status">
              {notice}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full border border-white bg-white py-3.5 text-xs font-semibold tracking-wider text-black uppercase transition-colors duration-150 hover:bg-white/90 disabled:opacity-50 cursor-pointer"
          >
            {submitting
              ? 'Processing...'
              : mode === 'login'
              ? 'Sign In to Evently'
              : mode === 'register'
              ? 'Create Authorized Account'
              : 'Send Password Reset Email'}
          </button>
        </form>
      </div>
    </div>
  );
}
