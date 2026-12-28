# Arquitectura — Recordatorios y Suscripciones (Fase 0 cerrada)

> **Estado:** Fase 0 definida y alineada. **No iniciar desarrollo todavía** hasta luz verde del dueño.

## 1. Decisiones cerradas
1. **App propia ligera + SQLite en el homelab** (detrás de Caddy).
   - **Descartados Enable Banking / PSD2 y Whisper Money:** el dueño no quiere terceros con acceso a sus datos bancarios.
   - **Descartado Tintero local** para esta app.
   - **Descartado OpenBot:** todo lo de bots se centraliza en **Orca** vía MCP.
2. **Multiusuario desde el día 1:**
   - La web app la usará también una **persona ajena sin acceso a Orca**.
   - Login propio + columna `user_id` en todas las tablas (`users`, `subscriptions`, `reminders`) con aislamiento estricto de datos.
   - Acceso externo (cuando se despliegue): a definir entre Tailscale o Caddy con autenticación robusta (nunca abierto sin login).
3. **Capa de IA en la web app (`/api/ai/ask`) a 0 € en API:**
   - Cliente genérico **OpenAI-compatible** configurable por `.env` (`AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`).
   - **Fallback automático** ante `429` (límite alcanzado) o error hacia un proveedor secundario (`AI_FALLBACK_*`).
   - Proveedores compatibles a coste 0 €:
     - **OpenCode Go** mientras siga activo el ciclo actual (sin renovar solo para esto).
     - **Gemini (Google AI Studio free tier)** vía endpoint OpenAI-compatible (0 € y 0 GPU).
     - **Ollama local pequeño (3B–4B) con `keep_alive=1m`** en la RTX 3050 de 4 GB (0 € y 100 % privado; libera VRAM al minuto para no chocar con el futuro plan de voz local).
   - Límite diario por usuario para evitar abusos o saturación.
4. **Capa de bots para el dueño (Orca + MCP):**
   - **Servidor MCP fino** sobre la API/SQLite con **token personal ligado exclusivamente al `user_id` del dueño** (el bot nunca ve datos de otros usuarios).
   - Se conectará a un **bot nuevo en Orca** (0 € extra, aprovecha las suscripciones ya activas en Orca).

---

## 2. Funcionalidad principal
- **Recordatorios y texto único:** feed único consumible desde el notch de **Mado**, **Arch Linux**, **Wallpaper Engine** y futura **app Android** (continuación del item 2 de `rym`).
- **Suscripciones y pagos mensuales:**
  - **Calendario visual en espiral** con logo de cada servicio en su fecha de cobro, total mensual en **EUR** y lista de próximos cargos.
  - Generación automática de recordatorios `remind_days_before` días antes de cada renovación.
- **Alta inicial asistida desde correo (Gmail/Outlook):**
  - Extracción del último año de recibos, facturas y renovaciones (`servicio`, `precio`, `moneda`, `periodicidad`, `día de cobro`, sin inventar datos).
  - **Pantalla de revisión manual** antes de guardar (añadir las que no salgan en el correo y quitar las que no interesen).
- **Consultas IA en la web app:** preguntas sobre el JSON estructurado del usuario logueado (< 2 KB: totales anuales/mensuales, próximos cobros, solapamientos).

---

## 3. Modelo de datos mínimo (SQLite, multiusuario)
- `users`: `id`, `username`, `password_hash`, `role`, `created_at`
- `subscriptions`: `id`, `user_id`, `name`, `logo_slug`, `domain`, `amount_original`, `currency`, `amount_eur`, `billing_cycle`, `billing_day`, `next_charge_date`, `remind_days_before`, `source` (`manual`|`email`), `active`, `notes`
- `reminders`: `id`, `user_id`, `subscription_id` (nullable), `text`, `due_at`, `done`, `show_in_feed`
- `api_tokens`: `id`, `user_id`, `scope` (`mcp`|`feed`), `token_hash`, `created_at`

---

## 4. Plan por fases (pendiente de luz verde para empezar)
1. **Fase 1 (MVP):** backend (FastAPI o Node/TS) + SQLite multiusuario + auth + CRUD `reminders`/`subscriptions` + calendario en espiral en EUR + endpoint de texto único con token (`feed`).
2. **Fase 2 (IA + Importación):** `/api/ai/ask` OpenAI-compatible con fallback automático (`429`) y tope diario + importación asistida desde Gmail con pantalla de revisión.
3. **Fase 3 (Orca + MCP):** servidor MCP fino ligado al `user_id` del dueño + alta del bot nuevo en Orca + webhooks de aviso antes de cobro.
