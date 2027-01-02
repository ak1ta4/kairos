import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, Bot, Cpu, Send, Sparkles } from 'lucide-react';
import type { AiAskResponse, AiStatusResponse } from '@kairos/shared';
import { api, ApiError } from '../lib/api';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  meta?: {
    provider: string;
    model: string;
    used_fallback: boolean;
  };
}

const QUICK_PROMPTS = [
  '¿Cuánto gasto este mes?',
  '¿Qué cobros vienen esta semana?',
  'Resumen del homelab',
  '¿Qué recordatorios tengo?',
];

export function AiAssistantView() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiStatus, setAiStatus] = useState<AiStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [usage, setUsage] = useState<AiAskResponse['usage'] | null>(null);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getAiStatus()
      .then((res) => {
        if (!active) return;
        setAiStatus(res);
        setUsage(res.usage);
      })
      .catch(() => {
        if (!active) return;
        setAiStatus(null);
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  async function sendQuestion(q: string) {
    const trimmed = q.trim();
    if (!trimmed || loading) return;

    setError(null);
    setQuestion('');
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };
    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);

    try {
      const res = await api.askAi(trimmed);
      setUsage(res.usage);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: res.answer,
          meta: {
            provider: res.provider,
            model: res.model,
            used_fallback: res.used_fallback,
          },
        },
      ]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Error al consultar al asistente IA.');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void sendQuestion(question);
  }

  return (
    <div className="flex h-[calc(100dvh-11.5rem)] flex-col gap-4 lg:h-[calc(100dvh-8.5rem)]">
      {/* Live AI Status Badge + Prompt Chips + Quota */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Live Status Pill */}
          <div className="glass-pill inline-flex items-center gap-2 px-3.5 py-1.5 text-xs">
            <span
              className={`h-2 w-2 rounded-full ${
                statusLoading
                  ? 'animate-pulse bg-[var(--gruv-yellow)]'
                  : aiStatus?.available
                    ? 'bg-[var(--gruv-green)] shadow-[0_0_8px_rgba(184,187,38,0.65)]'
                    : 'bg-[var(--gruv-red)]'
              }`}
            />
            {statusLoading ? (
              <span className="text-[var(--text-secondary)]">Comprobando IA…</span>
            ) : aiStatus?.available ? (
              <span className="font-mono text-[11px] text-[var(--text-primary)]">
                {aiStatus.active_model || 'LLM'} ·{' '}
                <span className="text-[var(--text-secondary)]">
                  {aiStatus.active_provider || 'local'}
                </span>
              </span>
            ) : (
              <span className="text-[var(--gruv-red)]">IA sin configurar / offline</span>
            )}
          </div>

          {QUICK_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={loading}
              onClick={() => void sendQuestion(prompt)}
              className="glass-pill pressable px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:bg-[var(--accent-soft)] disabled:opacity-50"
            >
              {prompt}
            </button>
          ))}
        </div>

        {usage && (
          <div className="glass-pill flex items-center gap-2 px-3.5 py-1.5 text-xs">
            <Cpu className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span className="text-[var(--text-secondary)]">Cuota:</span>
            <span className="font-semibold text-[var(--text-primary)] tabular-nums">
              {usage.remaining} / {usage.daily_limit}
            </span>
          </div>
        )}
      </div>

      {/* Frosted Glass Chat Container */}
      <div className="glass-panel flex-1 space-y-3.5 overflow-y-auto overscroll-contain p-4 sm:p-5">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <div className="glass-pill flex h-12 w-12 items-center justify-center border-[var(--accent-border)] text-[var(--accent)]">
              <Sparkles className="h-6 w-6" />
            </div>
            <p className="mt-3 text-sm font-semibold text-[var(--text-primary)]">
              Pregunta sobre tus gastos, renovaciones, recordatorios o el homelab
            </p>
            <p className="mt-1 max-w-md text-xs text-[var(--text-secondary)]">
              Avalon inyecta únicamente tu resumen compacto (&lt;2.5 KB) usando tu IA configurada o Ollama local (<span className="font-mono">qwen3:4b</span>).
            </p>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[85%] px-4 py-2.5 text-sm leading-relaxed sm:max-w-[75%] ${
                  m.role === 'user'
                    ? 'rounded-[20px] rounded-br-[6px] bg-[var(--accent)] font-medium text-[var(--accent-ink)] shadow-[0_6px_18px_-6px_rgba(254,128,25,0.45)]'
                    : 'glass-inset rounded-[20px] rounded-bl-[6px] text-[var(--text-primary)]'
                }`}
              >
                <div className="whitespace-pre-wrap">{m.text}</div>
                {m.meta && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-[var(--divider)] pt-2 text-[11px] text-[var(--text-secondary)]">
                    <span className="font-mono">
                      {m.meta.provider} · {m.meta.model}
                    </span>
                    {m.meta.used_fallback && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#FABD2F]/15 px-2 py-0.5 font-medium text-[var(--gruv-yellow)]">
                        <AlertTriangle className="h-3 w-3" />
                        Local fallback
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))
        )}

        {loading && (
          <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <Bot className="h-4 w-4 animate-pulse text-[var(--accent)]" />
            Pensando…
          </div>
        )}
        <div ref={scrollEndRef} />
      </div>

      {error && (
        <div className="rounded-2xl border border-[#FB4934]/35 bg-[#FB4934]/12 px-4 py-2.5 text-sm text-[var(--gruv-red)]">
          {error}
        </div>
      )}

      {/* Composer */}
      <form onSubmit={handleSubmit} className="glass-pill flex items-center gap-2 p-1.5 pl-4">
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Escribe tu pregunta…"
          disabled={loading}
          enterKeyHint="send"
          className="w-full bg-transparent text-base text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none sm:text-sm"
        />
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="btn-primary h-9 w-9 shrink-0 p-0"
          aria-label="Enviar pregunta"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
