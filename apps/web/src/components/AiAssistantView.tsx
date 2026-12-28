import { useState, type FormEvent } from 'react';
import { AlertTriangle, Bot, Cpu, Send, Sparkles, User } from 'lucide-react';
import type { AiAskResponse } from '@kairos/shared';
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
  '¿Cuánto gasto al año?',
  '¿Qué me cobran esta semana?',
  '¿Qué trials tengo activos?',
];

export function AiAssistantView() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [usage, setUsage] = useState<AiAskResponse['usage'] | null>(null);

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
    <div className="flex h-[calc(100vh-8rem)] flex-col gap-4 lg:h-[calc(100vh-5rem)]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Asistente IA</h1>
          <p className="mt-0.5 text-sm text-slate-400">
            Consultas sobre tus suscripciones y recordatorios a coste 0 €.
          </p>
        </div>

        {usage && (
          <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/80 px-3.5 py-2 text-xs">
            <Cpu className="h-3.5 w-3.5 text-cyan-400" />
            <span className="text-slate-400">Cuota diaria:</span>
            <span className="font-semibold text-white">
              {usage.remaining} / {usage.daily_limit} restantes
            </span>
          </div>
        )}
      </div>

      {/* Quick prompt chips */}
      <div className="flex flex-wrap gap-2">
        {QUICK_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={loading}
            onClick={() => void sendQuestion(prompt)}
            className="rounded-full border border-slate-800 bg-slate-900/80 px-3.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-emerald-500/50 hover:text-emerald-300 disabled:opacity-50"
          >
            {prompt}
          </button>
        ))}
      </div>

      {/* Messages */}
      <div className="glass-card flex-1 space-y-4 overflow-y-auto p-5">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-violet-500/30 bg-violet-500/10 text-violet-400">
              <Sparkles className="h-6 w-6" />
            </div>
            <p className="mt-3 text-sm font-semibold text-slate-200">
              Pregunta sobre tus gastos, renovaciones o recordatorios
            </p>
            <p className="mt-1 max-w-md text-xs text-slate-500">
              Kairos inyecta únicamente tu resumen estructurado (&lt;2 KB) sin compartir datos con otros usuarios.
            </p>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`flex gap-3 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {m.role === 'assistant' && (
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
                  <Bot className="h-4 w-4" />
                </div>
              )}

              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed sm:max-w-[75%] ${
                  m.role === 'user'
                    ? 'bg-emerald-500 text-slate-950 font-medium'
                    : 'border border-slate-800 bg-slate-950/80 text-slate-100'
                }`}
              >
                <div className="whitespace-pre-wrap">{m.text}</div>
                {m.meta && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-2 text-[11px] text-slate-400">
                    <span className="rounded-md bg-slate-900 px-2 py-0.5 font-mono text-cyan-300">
                      {m.meta.provider} · {m.meta.model}
                    </span>
                    {m.meta.used_fallback && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 font-medium text-amber-300">
                        <AlertTriangle className="h-3 w-3" />
                        Fallback activado
                      </span>
                    )}
                  </div>
                )}
              </div>

              {m.role === 'user' && (
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-slate-300">
                  <User className="h-4 w-4" />
                </div>
              )}
            </div>
          ))
        )}

        {loading && (
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Bot className="h-4 w-4 animate-pulse text-emerald-400" />
            Pensando...
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-300">
          {error}
        </div>
      )}

      {/* Input */}
      <form onSubmit={handleSubmit} className="flex gap-2.5">
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Escribe tu pregunta..."
          disabled={loading}
          className="input-field flex-1"
        />
        <button type="submit" disabled={loading || !question.trim()} className="btn-primary shrink-0">
          <Send className="h-4 w-4" />
          Enviar
        </button>
      </form>
    </div>
  );
}
