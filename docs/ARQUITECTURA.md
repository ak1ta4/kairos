# Arquitectura inicial — Recordatorios y Suscripciones

## 1. Objetivo
Construir un sistema self-hosted en el homelab (detrás de Caddy, solo LAN/Tailscale) que resuelva tres necesidades juntas sin duplicar lógica ni bases de datos:

1. **Recordatorios y texto único:** feed único consumible desde el notch de Mado, Arch Linux, Wallpaper Engine y futura app Android.
2. **Seguimiento de suscripciones y pagos mensuales:** calendario en espiral con logos por fecha, total mensual en EUR, próximos cargos y generación automática de recordatorios X días antes de cada cobro.
3. **Consultas IA y conexión con bots:** responder preguntas sobre gastos/renovaciones desde la web app y exponer operaciones limpias a **Orca**, **OpenBot** y otros clientes compatibles con **MCP**.

---

## 2. Dos opciones de arquitectura

### Opción A — Híbrida con Whisper Money (recomendada si quieres bancos reales)
- **Whisper Money** (`whisper-money/whisper-money`, Docker/Laravel):
  - Capa financiera principal con cifrado de extremo a extremo (E2EE).
  - Conexión bancaria europea real vía **Enable Banking (PSD2)** + importación CSV/manual.
  - **Servidor MCP integrado** con tokens acotados por superficie.
- **App ligera propia (`recordatorios-suscripciones`):**
  - Gestiona recordatorios, texto único (Mado/Arch/Wallpaper/Android) y la vista de **calendario en espiral**.
  - Se alimenta de Whisper Money (vía API/MCP) y/o del escaneo inicial de correo, y dispara avisos de renovación.

### Opción B — Minimalista (todo en una app ligera propia)
- Un único backend (FastAPI o Node/TS + SQLite) con dos módulos: `reminders` y `subscriptions`.
- **Importación inicial desde Gmail/Outlook** (por ejemplo vía conector de Google en Orca) extrayendo del último año: `servicio`, `precio`, `moneda`, `periodicidad` y `día de cobro`, con pantalla de confirmación manual (añadir lo que falte, quitar lo que sobre).
- **Un servidor MCP fino** sobre la API REST del backend para conectar **Orca** y **OpenBot** sin duplicar lógica.
- Si más adelante se quiere lectura bancaria sin mantener Laravel, se puede acoplar **BankMCP** (`noskillish/bankmcp`, puente MCP de solo lectura a Enable Banking).

---

## 3. Modelo de datos mínimo para suscripciones
- `id`, `name`, `logo_slug` / `domain`
- `amount_original`, `currency`, `amount_eur`
- `billing_cycle` (`monthly`, `yearly`, `weekly`, `custom`)
- `billing_day` / `next_charge_date`
- `remind_days_before` (genera/actualiza el recordatorio vinculado)
- `source` (`manual`, `email`, `bank`)
- `active` / `notes`

---

## 4. Capa de IA y bots (sin lógica duplicada)
- **Web app (`/api/ai/ask`):** inyecta el JSON estructurado de suscripciones (< 2 KB) a un proveedor configurable (**Tintero local** en `:8085` para privacidad total o API externa).
- **Bots con MCP (Orca, OpenBot, etc.):** consumen el mismo servidor MCP (4–6 tools: listar, añadir, resumen mensual, próximas renovaciones, crear recordatorio).
- **Avisos proactivos:** webhooks salientes del backend hacia Orca (p. ej. 3 días antes de un cargo).
- **Grok / Muse:** dejarlos para el final solo si aportan algo que no cubran ya Orca + el chat IA de la web app.

---

## 5. Fases propuestas
1. **Fase 0 (actual):** decidir Opción A (probar Whisper Money en Docker primero) vs Opción B, stack del backend/frontend y nombre definitivo del repo.
2. **Fase 1 (MVP):** backend + SQLite (`reminders` + `subscriptions`), API REST con tokens, vista de calendario en espiral en EUR y endpoint de texto único.
3. **Fase 2 (Importación + IA):** importación asistida desde Gmail con revisión manual + `/api/ai/ask` en la web app.
4. **Fase 3 (Bots y automatización):** servidor MCP único para Orca/OpenBot + webhooks de renovación.
