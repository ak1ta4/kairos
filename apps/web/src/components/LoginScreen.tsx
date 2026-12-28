import { useState, type FormEvent } from 'react';
import { Lock, ShieldCheck, Sparkles, User } from 'lucide-react';
import type { UserPublic } from '@kairos/shared';
import { api, ApiError } from '../lib/api';

interface LoginScreenProps {
  onSuccess: (user: UserPublic) => void;
}

export function LoginScreen({ onSuccess }: LoginScreenProps) {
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
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#090d16] px-4 py-12">
      {/* Subtle ambient glow */}
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-96 -translate-x-1/2 rounded-full bg-emerald-500/10 blur-3xl" />
      <div className="pointer-events-none absolute bottom-0 right-1/4 h-80 w-80 rounded-full bg-cyan-500/10 blur-3xl" />

      <div className="relative w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 shadow-lg shadow-emerald-500/10">
            <Sparkles className="h-7 w-7" />
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-white">Kairos</h1>
          <p className="mt-1.5 text-sm text-slate-400">
            Suscripciones en espiral, recordatorios y homelab
          </p>
        </div>

        <form onSubmit={handleSubmit} className="glass-card space-y-5 p-6 shadow-2xl sm:p-8">
          <div>
            <label htmlFor="username" className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
              Usuario
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                id="username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="tu-usuario"
                className="input-field pl-10"
              />
            </div>
          </div>

          <div>
            <label htmlFor="password" className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
              Contraseña
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="input-field pl-10"
              />
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowTotp((v) => !v)}
              className="flex items-center gap-1.5 text-xs font-medium text-cyan-400 transition hover:text-cyan-300"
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
                  maxLength={6}
                  pattern="[0-9]{6}"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Código de 6 dígitos"
                  className="input-field font-mono tracking-[0.25em]"
                />
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-300">
              {error}
            </div>
          )}

          <button type="submit" disabled={loading} className="btn-primary w-full py-3">
            {loading ? 'Iniciando sesión...' : 'Entrar en Kairos'}
          </button>

          <p className="text-center text-xs text-slate-500">
            Acceso privado · Las cuentas las gestiona el administrador.
          </p>
        </form>
      </div>
    </div>
  );
}
