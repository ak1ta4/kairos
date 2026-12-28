import { useState, type FormEvent } from 'react';
import { Sparkles, Trash2, X } from 'lucide-react';
import type { BillingCycle, Subscription, SubscriptionStatus } from '@kairos/shared';
import { api, ApiError, type CreateSubscriptionInput } from '../lib/api';
import { getTodayYmd, SUBSCRIPTION_COLORS } from '../lib/format';
import { BrandIcon, resolveBrand } from './BrandIcon';

interface SubscriptionPreset {
  name: string;
  domain: string;
  category: string;
  amount: string;
  currency: string;
  cycle: BillingCycle;
  color: string;
}

const SUBSCRIPTION_PRESETS: SubscriptionPreset[] = [
  { name: 'Netflix', domain: 'netflix.com', category: 'Streaming', amount: '12.99', currency: 'EUR', cycle: 'monthly', color: '#E50914' },
  { name: 'Spotify', domain: 'spotify.com', category: 'Música', amount: '10.99', currency: 'EUR', cycle: 'monthly', color: '#1DB954' },
  { name: 'iCloud+', domain: 'icloud.com', category: 'Cloud', amount: '2.99', currency: 'EUR', cycle: 'monthly', color: '#0A84FF' },
  { name: 'YouTube', domain: 'youtube.com', category: 'Streaming', amount: '13.99', currency: 'EUR', cycle: 'monthly', color: '#FF0000' },
  { name: 'ChatGPT', domain: 'chatgpt.com', category: 'IA', amount: '20.00', currency: 'USD', cycle: 'monthly', color: '#10A37F' },
  { name: 'Claude', domain: 'claude.ai', category: 'IA', amount: '20.00', currency: 'USD', cycle: 'monthly', color: '#D97757' },
  { name: 'Amazon Prime', domain: 'amazon.es', category: 'Compras', amount: '4.99', currency: 'EUR', cycle: 'monthly', color: '#FF9900' },
  { name: 'Disney+', domain: 'disneyplus.com', category: 'Streaming', amount: '8.99', currency: 'EUR', cycle: 'monthly', color: '#113CCF' },
  { name: 'Gym', domain: 'basic-fit.com', category: 'Salud', amount: '29.99', currency: 'EUR', cycle: 'monthly', color: '#FE8019' },
];

interface SubscriptionModalProps {
  subscription: Subscription | null;
  defaultDate?: string;
  onClose: () => void;
  onSaved: () => void;
}

export function SubscriptionModal({
  subscription,
  defaultDate,
  onClose,
  onSaved,
}: SubscriptionModalProps) {
  const isEdit = Boolean(subscription);

  const [name, setName] = useState(subscription?.name ?? '');
  const [domain, setDomain] = useState(subscription?.domain ?? '');
  const [category, setCategory] = useState(subscription?.category ?? '');
  const [amountOriginal, setAmountOriginal] = useState(
    subscription ? String(subscription.amount_original) : ''
  );
  const [currency, setCurrency] = useState(subscription?.currency ?? 'EUR');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>(subscription?.billing_cycle ?? 'monthly');
  const [customIntervalDays, setCustomIntervalDays] = useState(
    subscription?.custom_interval_days ? String(subscription.custom_interval_days) : '30'
  );
  const [nextChargeDate, setNextChargeDate] = useState(
    subscription?.next_charge_date ?? defaultDate ?? getTodayYmd()
  );
  const [remindDaysBefore, setRemindDaysBefore] = useState(
    String(subscription?.remind_days_before ?? 3)
  );
  const [status, setStatus] = useState<SubscriptionStatus>(subscription?.status ?? 'active');
  const [color, setColor] = useState(subscription?.color ?? '#FE8019');
  const [notes, setNotes] = useState(subscription?.notes ?? '');

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function applyPreset(preset: SubscriptionPreset) {
    setName(preset.name);
    setDomain(preset.domain);
    setCategory(preset.category);
    setAmountOriginal(preset.amount);
    setCurrency(preset.currency);
    setBillingCycle(preset.cycle);
    setColor(preset.color);
  }

  function handleNameChange(value: string) {
    setName(value);
    if (!isEdit && value.trim().length >= 3) {
      const matched = resolveBrand(value);
      if (matched) {
        if (!domain.trim() && matched.domain) {
          setDomain(matched.domain);
        }
        setColor(matched.color);
      }
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const amount = Number(amountOriginal.replace(',', '.'));
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Introduce un importe válido mayor que 0.');
      return;
    }

    const payload: CreateSubscriptionInput = {
      name: name.trim(),
      domain: domain.trim() || null,
      category: category.trim() || null,
      color,
      amount_original: amount,
      currency: currency.trim().toUpperCase() || 'EUR',
      billing_cycle: billingCycle,
      custom_interval_days: billingCycle === 'custom' ? Number(customIntervalDays) || 30 : null,
      next_charge_date: nextChargeDate,
      remind_days_before: Math.max(0, Number(remindDaysBefore) || 0),
      status,
      notes: notes.trim() || null,
    };

    setSaving(true);
    try {
      if (subscription) {
        await api.updateSubscription(subscription.id, payload);
      } else {
        await api.createSubscription(payload);
      }
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Error al guardar la suscripción.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!subscription) return;
    setDeleting(true);
    setError(null);
    try {
      await api.deleteSubscription(subscription.id);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Error al eliminar la suscripción.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="glass-panel max-h-[90dvh] w-full max-w-lg overflow-y-auto overscroll-contain p-5 sm:p-6">
        <div className="flex items-center justify-between border-b border-[var(--divider)] pb-4">
          <div className="flex items-center gap-3">
            <BrandIcon
              name={name.trim() || 'S'}
              id={subscription?.id ?? 0}
              domain={domain}
              color={color}
              size="md"
            />
            <h2 className="text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              {isEdit ? 'Editar suscripción' : 'Nueva suscripción'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="pressable rounded-full p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
            aria-label="Cerrar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 1-Tap Subscription Presets */}
        {!isEdit && (
          <div className="mt-4">
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[var(--text-tertiary)]">
              <Sparkles className="h-3 w-3 text-[var(--accent)]" />
              Plantillas rápidas (1 toque)
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {SUBSCRIPTION_PRESETS.map((preset) => {
                const selected = name.trim().toLowerCase() === preset.name.toLowerCase();
                return (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className={`pressable flex shrink-0 items-center gap-2 rounded-full border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      selected
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--glass-border)] bg-[var(--glass-bg-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-border)]'
                    }`}
                  >
                    <BrandIcon
                      name={preset.name}
                      id={0}
                      domain={preset.domain}
                      color={preset.color}
                      size="sm"
                      className="h-5 w-5 rounded-md text-[9px]"
                    />
                    <span>{preset.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Nombre *</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="Ej. Spotify, Netflix, iCloud+, Hetzner…"
                className="input-field"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Importe *</label>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0.01"
                required
                value={amountOriginal}
                onChange={(e) => setAmountOriginal(e.target.value)}
                placeholder="9.99"
                className="input-field tabular-nums"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Moneda</label>
              <select value={currency} onChange={(e) => setCurrency(e.target.value)} className="input-field">
                <option value="EUR">EUR (€)</option>
                <option value="USD">USD ($)</option>
                <option value="GBP">GBP (£)</option>
                <option value="CHF">CHF</option>
                <option value="CAD">CAD</option>
                <option value="MXN">MXN</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Periodicidad</label>
              <select
                value={billingCycle}
                onChange={(e) => setBillingCycle(e.target.value as BillingCycle)}
                className="input-field"
              >
                <option value="monthly">Mensual</option>
                <option value="yearly">Anual</option>
                <option value="weekly">Semanal</option>
                <option value="custom">Personalizado (días)</option>
              </select>
            </div>

            {billingCycle === 'custom' ? (
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Cada cuántos días
                </label>
                <input
                  type="number"
                  min="1"
                  max="730"
                  value={customIntervalDays}
                  onChange={(e) => setCustomIntervalDays(e.target.value)}
                  className="input-field tabular-nums"
                />
              </div>
            ) : (
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Estado</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as SubscriptionStatus)}
                  className="input-field"
                >
                  <option value="active">Activa</option>
                  <option value="trial">Trial</option>
                  <option value="paused">Pausada</option>
                  <option value="cancelled">Cancelada</option>
                </select>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Próximo cobro *
              </label>
              <input
                type="date"
                required
                value={nextChargeDate}
                onChange={(e) => setNextChargeDate(e.target.value)}
                className="input-field tabular-nums"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Avisar días antes
              </label>
              <input
                type="number"
                min="0"
                max="60"
                value={remindDaysBefore}
                onChange={(e) => setRemindDaysBefore(e.target.value)}
                className="input-field tabular-nums"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Categoría</label>
              <input
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Streaming, Cloud, IA…"
                className="input-field"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Dominio (opcional)
              </label>
              <input
                type="text"
                autoCapitalize="none"
                autoCorrect="off"
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="spotify.com"
                className="input-field"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
              Color del servicio
            </label>
            <div className="flex flex-wrap gap-2">
              {['#FE8019', ...SUBSCRIPTION_COLORS].map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setColor(hex)}
                  className={`pressable h-7 w-7 rounded-full border-2 transition ${
                    color === hex
                      ? 'scale-110 border-[var(--accent)] ring-2 ring-[var(--accent-soft)]'
                      : 'border-transparent opacity-80 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: hex }}
                  aria-label={`Color ${hex}`}
                />
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Notas</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Plan familiar, cuenta asociada, etc."
              className="input-field resize-none"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-[#FB4934]/35 bg-[#FB4934]/12 px-3.5 py-2.5 text-sm text-[var(--gruv-red)]">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 border-t border-[var(--divider)] pt-4">
            {isEdit ? (
              <button type="button" onClick={handleDelete} disabled={deleting} className="btn-danger">
                <Trash2 className="h-4 w-4" />
                {deleting ? 'Eliminando…' : 'Eliminar'}
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button type="button" onClick={onClose} className="btn-secondary">
                Cancelar
              </button>
              <button type="submit" disabled={saving} className="btn-primary">
                {saving ? 'Guardando…' : isEdit ? 'Guardar' : 'Crear'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
