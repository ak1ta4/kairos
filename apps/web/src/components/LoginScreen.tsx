import { useState, type FormEvent } from 'react';
import { Lock, Moon, Orbit, ShieldCheck, Sun, User } from 'lucide-react';
import type { UserPublic } from '@kairos/shared';
import { api, ApiError } from '../lib/api';
import { useTheme } from '../lib/theme';

interface LoginScreenProps {
  onSuccess: (user: UserPublic) => void;
}

export function LoginScreen({ onSuccess }: LoginScreenProps) {
  const { theme, toggleTheme } = useTheme();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [showTotp, setShowTotp] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const payload: { username: string; password: string; totp_code?: string } = {
        username: username.trim(),
        password,
      };
      if (totpCode.trim()) {
        payload.totp_code = totpCode.trim();
      }
      const res = await api.login(payload);
      onSuccess(res.user);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.message.toLowerCase().includes('totp') || err.code === 'TOTP_REQUIRED') {
          setShowTotp(true);
        }
        setError(err.message);
      } else {
        setError('No se pudo conectar con el servidor de Kairos.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative flex min-h-[100dvh] items-center justify-center px-4 py-12">
      <div className="fixed right-5 top-[max(20px,env(safe-area-inset-top,0px))] z-20">
        <button
          type="button"
          onClick={toggleTheme}
          className="glass-icon-btn"
          title={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
          aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
        >
          {theme === 'dark' ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
        </button>
      </div>

      <div className="w-full max-w-[400px]">
        <div className="mb-7 text-center">
          <div className="glass-pill mx-auto mb-4 flex h-14 w-14 items-center justify-center border-[var(--accent-border)] text-[var(--accent)]">
            <Orbit className="h-7 w-7" />
          </div>
          <h1 className="text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)]">
            Kairos
          </h1>
          <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
            Suscripciones, recordatorios y homelab
          </p>
        </div>

        <form onSubmit={handleSubmit} className="glass-panel space-y-4 p-6 sm:p-7">
          <div>
            <label
              htmlFor="username"
              className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Usuario
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-tertiary)]" />
              <input
                id="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="tu-usuario"
                className="input-field pl-10 text-base"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="password"
              className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Contraseña
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-tertiary)]" />
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="input-field pl-10 text-base"
              />
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowTotp((v) => !v)}
              className="flex items-center gap-1.5 text-xs font-medium text-[var(--accent)] transition-opacity hover:opacity-80"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {showTotp ? 'Ocultar código 2FA (TOTP)' : 'Tengo verificación en 2 pasos (TOTP)'}
            </button>

            {showTotp && (
              <div className="mt-2.5">
                <input
                  id="totp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  pattern="[0-9]{6}"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Código de 6 dígitos"
                  className="input-field font-mono text-base tracking-[0.25em] tabular-nums"
                />
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/12 px-3.5 py-2.5 text-sm text-rose-600 dark:text-rose-300">
              {error}
            </div>
          )}

          <button type="submit" disabled={loading} className="btn-primary w-full py-3">
            {loading ? 'Iniciando sesión…' : 'Entrar en Kairos'}
          </button>

          <p className="text-center text-xs text-[var(--text-tertiary)]">
            Acceso privado · Cuentas gestionadas por el administrador
          </p>
        </form>
      </div>
    </div>
  );
}
