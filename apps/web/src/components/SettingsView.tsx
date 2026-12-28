import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  LogOut,
  Plus,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import type { ApiTokenPublic, TokenScope, UserPublic, UserRole } from '@kairos/shared';
import { api, ApiError, type TotpSetupResponse } from '../lib/api';
import { formatDateTime } from '../lib/format';

interface SettingsViewProps {
  user: UserPublic;
  onUserUpdated: (user: UserPublic) => void;
  onLogout?: () => void;
}

export function SettingsView({ user, onUserUpdated, onLogout }: SettingsViewProps) {
  // Password change
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwStatus, setPwStatus] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwLoading, setPwLoading] = useState(false);

  // TOTP 2FA
  const [totpSetup, setTotpSetup] = useState<TotpSetupResponse | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [totpMsg, setTotpMsg] = useState<string | null>(null);
  const [totpError, setTotpError] = useState<string | null>(null);
  const [totpLoading, setTotpLoading] = useState(false);

  // API Tokens
  const [tokens, setTokens] = useState<ApiTokenPublic[]>([]);
  const [tokenName, setTokenName] = useState('');
  const [tokenScope, setTokenScope] = useState<TokenScope>('feed');
  const [createdPlainToken, setCreatedPlainToken] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  // Admin Users
  const [users, setUsers] = useState<UserPublic[]>([]);
  const [newUsername, setNewUsername] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('user');
  const [newUserAiLimit, setNewUserAiLimit] = useState('25');
  const [userError, setUserError] = useState<string | null>(null);

  const loadTokensAndUsers = useCallback(async () => {
    try {
      const tks = await api.listTokens();
      setTokens(tks);
    } catch {
      // ignore
    }
    if (user.role === 'admin') {
      try {
        const list = await api.listUsers();
        setUsers(list);
      } catch {
        // ignore
      }
    }
  }, [user.role]);

  useEffect(() => {
    void loadTokensAndUsers();
  }, [loadTokensAndUsers]);

  async function handlePasswordChange(e: FormEvent) {
    e.preventDefault();
    setPwError(null);
    setPwStatus(null);
    setPwLoading(true);
    try {
      await api.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setPwStatus('Contraseña actualizada correctamente.');
    } catch (err) {
      setPwError(err instanceof ApiError ? err.message : 'No se pudo cambiar la contraseña.');
    } finally {
      setPwLoading(false);
    }
  }

  async function handleStartTotp() {
    setTotpError(null);
    setTotpMsg(null);
    setTotpLoading(true);
    try {
      const res = await api.setupTotp();
      setTotpSetup(res);
    } catch (err) {
      setTotpError(err instanceof ApiError ? err.message : 'No se pudo iniciar la configuración 2FA.');
    } finally {
      setTotpLoading(false);
    }
  }

  async function handleVerifyTotp(e: FormEvent) {
    e.preventDefault();
    setTotpError(null);
    setTotpMsg(null);
    setTotpLoading(true);
    try {
      await api.verifyTotp(totpCode.trim());
      setTotpSetup(null);
      setTotpCode('');
      setTotpMsg('2FA activado correctamente.');
      onUserUpdated({ ...user, totp_enabled: true });
    } catch (err) {
      setTotpError(err instanceof ApiError ? err.message : 'Código TOTP inválido.');
    } finally {
      setTotpLoading(false);
    }
  }

  async function handleDisableTotp(e: FormEvent) {
    e.preventDefault();
    setTotpError(null);
    setTotpMsg(null);
    setTotpLoading(true);
    try {
      await api.disableTotp(totpCode.trim());
      setTotpCode('');
      setTotpMsg('2FA desactivado.');
      onUserUpdated({ ...user, totp_enabled: false });
    } catch (err) {
      setTotpError(err instanceof ApiError ? err.message : 'No se pudo desactivar 2FA.');
    } finally {
      setTotpLoading(false);
    }
  }

  async function handleCreateToken(e: FormEvent) {
    e.preventDefault();
    if (!tokenName.trim()) return;
    setTokenError(null);
    try {
      const res = await api.createToken({ name: tokenName.trim(), scope: tokenScope });
      setCreatedPlainToken(res.token);
      setTokenName('');
      await loadTokensAndUsers();
    } catch (err) {
      setTokenError(err instanceof ApiError ? err.message : 'No se pudo crear el token.');
    }
  }

  async function handleDeleteToken(id: number) {
    try {
      await api.deleteToken(id);
      await loadTokensAndUsers();
    } catch (err) {
      setTokenError(err instanceof ApiError ? err.message : 'No se pudo revocar el token.');
    }
  }

  async function copyPlainToken() {
    if (!createdPlainToken) return;
    try {
      await navigator.clipboard.writeText(createdPlainToken);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 2000);
    } catch {
      // ignore
    }
  }

  async function handleCreateUser(e: FormEvent) {
    e.preventDefault();
    setUserError(null);
    try {
      await api.createUser({
        username: newUsername.trim(),
        password: newUserPassword,
        role: newUserRole,
        ai_daily_limit: Math.max(0, Number(newUserAiLimit) || 0),
      });
      setNewUsername('');
      setNewUserPassword('');
      setNewUserRole('user');
      setNewUserAiLimit('25');
      await loadTokensAndUsers();
    } catch (err) {
      setUserError(err instanceof ApiError ? err.message : 'No se pudo crear el usuario.');
    }
  }

  async function handleToggleUserActive(u: UserPublic) {
    try {
      await api.updateUser(u.id, { active: !u.active });
      await loadTokensAndUsers();
    } catch (err) {
      setUserError(err instanceof ApiError ? err.message : 'No se pudo actualizar el usuario.');
    }
  }

  return (
    <div className="space-y-6">
      {/* Account Summary Strip */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <div className="text-base font-semibold text-[var(--text-primary)]">{user.username}</div>
          <div className="text-xs text-[var(--text-secondary)]">
            Rol {user.role} · Límite IA diario: <span className="tabular-nums">{user.ai_daily_limit}</span>
          </div>
        </div>
        {onLogout && (
          <button type="button" onClick={onLogout} className="btn-danger lg:hidden">
            <LogOut className="h-4 w-4" />
            Cerrar sesión
          </button>
        )}
      </div>

      {/* iOS-style Grouped Settings Cards */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Password Change */}
        <form onSubmit={handlePasswordChange} className="glass-card space-y-4 p-5 sm:p-6">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Lock className="h-4 w-4 text-[#007AFF]" />
            Cambiar contraseña
          </div>

          <div>
            <label className="mb-1 block text-xs text-[var(--text-secondary)]">Contraseña actual</label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="input-field"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-[var(--text-secondary)]">
              Nueva contraseña (mín. 8 caracteres)
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="input-field"
            />
          </div>

          {pwError && <p className="text-xs text-rose-600 dark:text-rose-400">{pwError}</p>}
          {pwStatus && <p className="text-xs text-emerald-700 dark:text-emerald-400">{pwStatus}</p>}

          <button type="submit" disabled={pwLoading} className="btn-primary">
            {pwLoading ? 'Guardando…' : 'Actualizar contraseña'}
          </button>
        </form>

        {/* TOTP 2FA */}
        <div className="glass-card space-y-4 p-5 sm:p-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <ShieldCheck className="h-4 w-4 text-[#007AFF]" />
              Autenticación 2FA (TOTP)
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                user.totp_enabled
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-500/15 text-[var(--text-secondary)]'
              }`}
            >
              {user.totp_enabled ? 'Activo' : 'Inactivo'}
            </span>
          </div>

          {!user.totp_enabled && !totpSetup && (
            <div className="space-y-3">
              <p className="text-xs text-[var(--text-secondary)]">
                Protege tu cuenta con un código temporal de 6 dígitos (1Password, Bitwarden, Google Authenticator).
              </p>
              <button
                type="button"
                onClick={() => void handleStartTotp()}
                disabled={totpLoading}
                className="btn-secondary"
              >
                Configurar 2FA
              </button>
            </div>
          )}

          {totpSetup && (
            <form onSubmit={handleVerifyTotp} className="space-y-3">
              <div className="glass-inset p-3 text-xs">
                <div className="text-[var(--text-secondary)]">Clave secreta (Base32):</div>
                <div className="mt-1 break-all font-mono font-semibold text-[#007AFF]">{totpSetup.secret}</div>
                <div className="mt-2 text-[var(--text-tertiary)]">URI otpauth:</div>
                <div className="mt-0.5 break-all font-mono text-[11px] text-[var(--text-secondary)]">
                  {totpSetup.otpauth_uri}
                </div>
              </div>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Introduce el código de 6 dígitos"
                className="input-field font-mono tracking-[0.2em] tabular-nums"
              />
              <button type="submit" disabled={totpLoading} className="btn-primary">
                Verificar y activar
              </button>
            </form>
          )}

          {user.totp_enabled && (
            <form onSubmit={handleDisableTotp} className="space-y-3">
              <p className="text-xs text-[var(--text-secondary)]">
                Para desactivar 2FA, introduce un código TOTP válido actual.
              </p>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Código de 6 dígitos"
                className="input-field font-mono tracking-[0.2em] tabular-nums"
              />
              <button type="submit" disabled={totpLoading} className="btn-danger">
                Desactivar 2FA
              </button>
            </form>
          )}

          {totpError && <p className="text-xs text-rose-600 dark:text-rose-400">{totpError}</p>}
          {totpMsg && <p className="text-xs text-emerald-700 dark:text-emerald-400">{totpMsg}</p>}
        </div>
      </div>

      {/* API Tokens */}
      <div className="glass-card space-y-5 p-5 sm:p-6">
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
          <KeyRound className="h-4 w-4 text-[#007AFF]" />
          Tokens de API (Mado, MCP, Atajos iOS)
        </div>

        <form onSubmit={handleCreateToken} className="flex flex-col gap-2.5 sm:flex-row">
          <input
            type="text"
            required
            value={tokenName}
            onChange={(e) => setTokenName(e.target.value)}
            placeholder="Nombre del token (ej. Mado Notch, Orca MCP, Siri WoL)"
            className="input-field flex-1"
          />
          <select
            value={tokenScope}
            onChange={(e) => setTokenScope(e.target.value as TokenScope)}
            className="input-field sm:w-44"
          >
            <option value="feed">feed (Texto único)</option>
            <option value="mcp">mcp (Bot Orca)</option>
            {user.role === 'admin' && <option value="wol">wol (Wake-on-LAN)</option>}
            <option value="full">full (Completo)</option>
          </select>
          <button type="submit" className="btn-primary shrink-0">
            <Plus className="h-4 w-4" />
            Generar
          </button>
        </form>

        {createdPlainToken && (
          <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/12 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                Copia este token ahora — no volverá a mostrarse:
              </span>
              <button
                type="button"
                onClick={() => void copyPlainToken()}
                className="pressable inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-3 py-1 text-xs font-semibold text-emerald-800 dark:text-emerald-200"
              >
                {copiedToken ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedToken ? 'Copiado' : 'Copiar'}
              </button>
            </div>
            <div className="mt-2 break-all font-mono text-xs text-[var(--text-primary)]">
              {createdPlainToken}
            </div>
          </div>
        )}

        {tokenError && <p className="text-xs text-rose-600 dark:text-rose-400">{tokenError}</p>}

        <div className="divide-y divide-[var(--divider)]">
          {tokens.length === 0 ? (
            <p className="py-4 text-center text-xs text-[var(--text-secondary)]">No tienes tokens creados.</p>
          ) : (
            tokens.map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-[var(--text-primary)]">{t.name}</span>
                    <span className="rounded-full bg-[#007AFF]/15 px-2 py-0.5 font-mono text-[11px] font-medium text-[#007AFF] dark:text-sky-300">
                      {t.scope}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Prefijo <span className="font-mono">{t.prefix}…</span> · Último uso:{' '}
                    <span className="tabular-nums">{formatDateTime(t.last_used_at)}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDeleteToken(t.id)}
                  className="pressable rounded-full p-2 text-[var(--text-tertiary)] transition-colors hover:bg-rose-500/15 hover:text-rose-500"
                  title="Revocar token"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Admin-only User Management */}
      {user.role === 'admin' && (
        <div className="glass-card space-y-5 p-5 sm:p-6">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Users className="h-4 w-4 text-[#007AFF]" />
            Gestión de usuarios
          </div>

          <form onSubmit={handleCreateUser} className="grid grid-cols-1 gap-2.5 sm:grid-cols-5">
            <input
              type="text"
              required
              autoCapitalize="none"
              autoCorrect="off"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              placeholder="Usuario"
              className="input-field"
            />
            <input
              type="password"
              required
              minLength={8}
              value={newUserPassword}
              onChange={(e) => setNewUserPassword(e.target.value)}
              placeholder="Contraseña (8+)"
              className="input-field"
            />
            <select
              value={newUserRole}
              onChange={(e) => setNewUserRole(e.target.value as UserRole)}
              className="input-field"
            >
              <option value="user">user</option>
              <option value="admin">admin</option>
            </select>
            <input
              type="number"
              min="0"
              max="500"
              value={newUserAiLimit}
              onChange={(e) => setNewUserAiLimit(e.target.value)}
              placeholder="Límite IA/día"
              className="input-field tabular-nums"
            />
            <button type="submit" className="btn-primary">
              <UserPlus className="h-4 w-4" />
              Crear
            </button>
          </form>

          {userError && <p className="text-xs text-rose-600 dark:text-rose-400">{userError}</p>}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--divider)] text-xs text-[var(--text-secondary)]">
                <tr>
                  <th className="py-2.5 pr-4 font-medium">Usuario</th>
                  <th className="px-3 py-2.5 font-medium">Rol</th>
                  <th className="px-3 py-2.5 font-medium">Límite IA</th>
                  <th className="px-3 py-2.5 font-medium">Estado</th>
                  <th className="pl-3 py-2.5 text-right font-medium">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--divider)]">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 pr-4 font-medium text-[var(--text-primary)]">{u.username}</td>
                    <td className="px-3 py-3 text-xs text-[#007AFF] dark:text-sky-300">{u.role}</td>
                    <td className="px-3 py-3 font-mono text-xs text-[var(--text-secondary)] tabular-nums">
                      {u.ai_daily_limit}/día
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          u.active
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {u.active ? 'Activo' : 'Desactivado'}
                      </span>
                    </td>
                    <td className="pl-3 py-3 text-right">
                      {u.id !== user.id && (
                        <button
                          type="button"
                          onClick={() => void handleToggleUserActive(u)}
                          className="btn-secondary px-3 py-1 text-xs"
                        >
                          {u.active ? 'Desactivar' : 'Activar'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
