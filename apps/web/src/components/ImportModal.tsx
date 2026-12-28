import { useState } from 'react';
import { Check, FileSpreadsheet, Mail, Upload, X } from 'lucide-react';
import type { BillingCycle, ImportDraftItem } from '@kairos/shared';
import { api, ApiError, type CreateSubscriptionInput } from '../lib/api';

interface ImportModalProps {
  onClose: () => void;
  onImported: () => void;
}

interface EditableDraft extends ImportDraftItem {
  selected: boolean;
}

const SAMPLE_CSV = `name,amount,currency,billing_cycle,next_charge_date
Spotify,10.99,EUR,monthly,2026-01-15
Netflix,12.99,EUR,monthly,2026-01-20
Hetzner,5.35,EUR,monthly,2026-01-05`;

export function ImportModal({ onClose, onImported }: ImportModalProps) {
  const [step, setStep] = useState<'input' | 'review'>('input');
  const [mode, setMode] = useState<'csv' | 'emails_json'>('csv');
  const [content, setContent] = useState('');
  const [drafts, setDrafts] = useState<EditableDraft[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handlePreview() {
    if (!content.trim()) {
      setError('Pega el contenido CSV o JSON de recibos para analizar.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const items = await api.importPreview(mode, content);
      if (items.length === 0) {
        setError('No se detectaron suscripciones válidas en el contenido proporcionado.');
        return;
      }
      setDrafts(items.map((item) => ({ ...item, selected: true })));
      setStep('review');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Error al analizar la importación.');
    } finally {
      setLoading(false);
    }
  }

  function updateDraft(tempId: string, patch: Partial<EditableDraft>) {
    setDrafts((prev) => prev.map((d) => (d.temp_id === tempId ? { ...d, ...patch } : d)));
  }

  async function handleConfirm() {
    const selected = drafts.filter((d) => d.selected);
    if (selected.length === 0) {
      setError('Selecciona al menos una suscripción para importar.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const payload: CreateSubscriptionInput[] = selected.map((d) => ({
        name: d.name.trim(),
        domain: d.domain,
        amount_original: Number(d.amount_original),
        currency: d.currency.toUpperCase(),
        amount_eur: Number(d.amount_eur) || undefined,
        billing_cycle: d.billing_cycle,
        billing_day: d.billing_day,
        next_charge_date: d.next_charge_date,
        remind_days_before: 3,
        source: d.source,
        status: 'active',
      }));
      await api.importConfirm(payload);
      onImported();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Error al confirmar la importación.');
    } finally {
      setLoading(false);
    }
  }

  const selectedCount = drafts.filter((d) => d.selected).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <div className="glass-panel flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden p-5 sm:p-6">
        <div className="flex items-center justify-between border-b border-[var(--divider)] pb-4">
          <div>
            <h2 className="text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              Importar suscripciones
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {step === 'input'
                ? 'Paso 1 de 2 · Pega un CSV o JSON de recibos'
                : `Paso 2 de 2 · Revisa y confirma (${selectedCount} seleccionadas)`}
            </p>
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

        <div className="mt-4 flex-1 overflow-y-auto overscroll-contain">
          {step === 'input' ? (
            <div className="space-y-4">
              <div className="glass-pill inline-flex p-1">
                <button
                  type="button"
                  onClick={() => setMode('csv')}
                  className={`pressable flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    mode === 'csv'
                      ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  CSV
                </button>
                <button
                  type="button"
                  onClick={() => setMode('emails_json')}
                  className={`pressable flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    mode === 'emails_json'
                      ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Mail className="h-3.5 w-3.5" />
                  Recibos JSON
                </button>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">
                    {mode === 'csv' ? 'Contenido CSV' : 'Array JSON de correos/recibos'}
                  </label>
                  {mode === 'csv' && (
                    <button
                      type="button"
                      onClick={() => setContent(SAMPLE_CSV)}
                      className="text-xs font-medium text-[var(--accent)] hover:opacity-80"
                    >
                      Cargar ejemplo
                    </button>
                  )}
                </div>
                <textarea
                  rows={10}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder={
                    mode === 'csv'
                      ? SAMPLE_CSV
                      : '[{"subject": "Recibo Spotify 10,99 EUR", "from": "billing@spotify.com", "date": "2026-01-15", "body": "..."}]'
                  }
                  className="input-field font-mono text-xs"
                />
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--divider)] text-xs text-[var(--text-secondary)]">
                  <tr>
                    <th className="py-2.5 pr-3 font-medium">Incluir</th>
                    <th className="px-2 py-2.5 font-medium">Servicio</th>
                    <th className="px-2 py-2.5 font-medium">Importe</th>
                    <th className="px-2 py-2.5 font-medium">Moneda</th>
                    <th className="px-2 py-2.5 font-medium">Ciclo</th>
                    <th className="px-2 py-2.5 font-medium">Próximo cobro</th>
                    <th className="pl-2 py-2.5 font-medium">Confianza</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--divider)]">
                  {drafts.map((d) => (
                    <tr key={d.temp_id} className={d.selected ? '' : 'opacity-45'}>
                      <td className="py-2.5 pr-3">
                        <input
                          type="checkbox"
                          checked={d.selected}
                          onChange={(e) => updateDraft(d.temp_id, { selected: e.target.checked })}
                          className="h-4 w-4 rounded accent-[var(--accent)]"
                        />
                      </td>
                      <td className="px-2 py-2.5">
                        <input
                          type="text"
                          value={d.name}
                          onChange={(e) => updateDraft(d.temp_id, { name: e.target.value })}
                          className="input-field py-1.5 text-xs"
                        />
                      </td>
                      <td className="px-2 py-2.5">
                        <input
                          type="number"
                          step="0.01"
                          value={d.amount_original}
                          onChange={(e) =>
                            updateDraft(d.temp_id, { amount_original: Number(e.target.value) })
                          }
                          className="input-field w-24 py-1.5 text-xs tabular-nums"
                        />
                      </td>
                      <td className="px-2 py-2.5">
                        <input
                          type="text"
                          maxLength={3}
                          value={d.currency}
                          onChange={(e) =>
                            updateDraft(d.temp_id, { currency: e.target.value.toUpperCase() })
                          }
                          className="input-field w-16 py-1.5 text-xs uppercase"
                        />
                      </td>
                      <td className="px-2 py-2.5">
                        <select
                          value={d.billing_cycle}
                          onChange={(e) =>
                            updateDraft(d.temp_id, { billing_cycle: e.target.value as BillingCycle })
                          }
                          className="input-field py-1.5 text-xs"
                        >
                          <option value="monthly">Mensual</option>
                          <option value="yearly">Anual</option>
                          <option value="weekly">Semanal</option>
                          <option value="custom">Personalizado</option>
                        </select>
                      </td>
                      <td className="px-2 py-2.5">
                        <input
                          type="date"
                          value={d.next_charge_date}
                          onChange={(e) => updateDraft(d.temp_id, { next_charge_date: e.target.value })}
                          className="input-field py-1.5 text-xs tabular-nums"
                        />
                      </td>
                      <td className="pl-2 py-2.5">
                        <span
                          className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            d.confidence === 'high'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : d.confidence === 'medium'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {d.confidence === 'high' ? 'Alta' : d.confidence === 'medium' ? 'Media' : 'Baja'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-500/35 bg-rose-500/12 px-3.5 py-2.5 text-sm text-rose-600 dark:text-rose-300">
            {error}
          </div>
        )}

        <div className="mt-5 flex items-center justify-between border-t border-[var(--divider)] pt-4">
          {step === 'review' ? (
            <button type="button" onClick={() => setStep('input')} className="btn-secondary">
              Volver atrás
            </button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="btn-secondary">
              Cancelar
            </button>
            {step === 'input' ? (
              <button type="button" onClick={handlePreview} disabled={loading} className="btn-primary">
                <Upload className="h-4 w-4" />
                {loading ? 'Analizando…' : 'Previsualizar'}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleConfirm}
                disabled={loading || selectedCount === 0}
                className="btn-primary"
              >
                <Check className="h-4 w-4" />
                {loading ? 'Importando…' : `Importar ${selectedCount}`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
