# Plan Maestro y Arquitectura — Recordatorios, Suscripciones y Control Personal

> **Estado:** Fase 0 cerrada y ampliada (2026-12-28). **No iniciar desarrollo todavía** hasta luz verde del dueño.

---

## 1. Visión general
Unificar en un **único backend ligero self-hosted en el homelab** (detrás de Caddy HTTPS) tres necesidades cotidianas que comparten infraestructura, usuarios y notificaciones, con acceso tanto desde escritorio/web como desde iPhone (sin necesidad de Mac):

1. **Recordatorios y texto único (`reminders` + `feed`):** notas rápidas y recordatorios con un endpoint de texto único visible en el notch de **Mado** (Windows 11), **Arch Linux**, **Wallpaper Engine** y móvil.
2. **Suscripciones y pagos mensuales (`subscriptions`):** calendario visual en espiral con logos por fecha, total mensual en **EUR**, próximos cobros, recordatorios automáticos antes de cada cargo y alta asistida desde correo.
3. **Control remoto de PC y Homelab (`control`, solo rol `admin`, inspirado en `TimBlazic/PluggedIn`):** lanzar **Wake-on-LAN (WoL)** desde el homelab 24/7 hacia el PC principal en LAN, consultar estado del servidor/PC y ejecutar controles cotidianos seguros (sin exponerlo a otros usuarios).

---

## 2. Decisiones cerradas y descartes

### Qué SÍ entra
- **Backend propio ligero + SQLite** en contenedor Docker endurecido en el homelab, detrás de Caddy.
- **Multiusuario real con roles (`admin` / `user`) desde el día 1:**
  - La web app la usará también una **persona ajena sin acceso a Orca**.
  - Aislamiento estricto por `user_id` en todas las tablas (`subscriptions`, `reminders`, `ai_usage`, `api_tokens`).
  - El módulo `control` (WoL, estado del homelab/PC, terminal/archivos) es **exclusivo de `admin`** (bloqueado en backend y oculto en UI para `user`).
- **Capa de IA (`/api/ai/ask`) a 0 € en API:**
  - Cliente genérico **OpenAI-compatible** configurado por `.env` (`AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`).
  - **Fallback automático** ante `429` (límite alcanzado) o error hacia un proveedor secundario (`AI_FALLBACK_*`).
  - Proveedores compatibles a coste 0 €:
    1. **OpenCode Go** mientras siga vigente el ciclo actual (sin renovar solo para esto).
    2. **Gemini (Google AI Studio free tier)** vía endpoint OpenAI-compatible (0 € y 0 GPU).
    3. **Ollama local pequeño (3B–4B) con `keep_alive=1m`** en la RTX 3050 de 4 GB (0 € y 100 % privado; libera VRAM al minuto para no chocar con el futuro plan de voz local STT/TTS).
  - Tope diario de consultas por usuario (`ai_daily_limit`) para evitar abusos o agotamiento de cuota.
  - Payload mínimo: se inyecta solo el JSON estructurado de suscripciones/recordatorios del usuario logueado (< 2 KB), sin RAG.
- **Capa de bots para el dueño (Orca + MCP):**
  - **Servidor MCP fino** sobre la API/SQLite con **token personal ligado exclusivamente al `user_id` del dueño** (el bot jamás ve datos de otros usuarios).
  - Se enchufará a un **bot nuevo en Orca** (0 € extra; aprovecha las suscripciones ya activas en Orca).
- **Alta inicial asistida desde correo (Gmail/Outlook):**
  - Escaneo del último año de recibos, facturas y renovaciones extrayendo estrictamente `servicio`, `precio`, `moneda`, `periodicidad` y `día de cobro` (sin inventar datos).
  - **Pantalla de revisión manual** antes de importar (añadir las que falten, descartar las que no interesen).

### Qué se DESCARTA (y por qué)
- **Enable Banking / PSD2 y Whisper Money:** descartados porque el dueño no quiere terceros con acceso a sus datos bancarios.
- **Tintero local (PC principal):** descartado como dependencia de esta web app (el PC puede estar apagado).
- **OpenBot:** descartado; duplica el orquestador que ya ofrece Orca con MCP nativo.
- **Pagar API por uso:** descartado por decisión explícita del dueño (0 € en API).
- **LLM residente permanente en la RTX 3050 (4 GB VRAM):** descartado para reservar la GPU al futuro plan de voz local.

---

## 3. Estrategia iPhone sin Mac (App nativa con SideStore como prioridad)

### Cliente móvil principal — App iOS nativa sin Mac (SideStore, 0 €)
- **Decisión del dueño:** priorizar **app nativa en iPhone instalada con SideStore** (en lugar de PWA).
- **Stack cliente recomendado:** **Expo (React Native + TypeScript)** (permite compilar `.ipa` sin Mac y compartir lógica/componentes con la web de escritorio) o SwiftUI.
- **Compilación en la nube sin Mac:**
  - **GitHub Actions (`macos-latest`)** o **Expo EAS Build** (capa gratuita) para generar el `.ipa`.
- **Instalación en el iPhone a 0 € con SideStore:**
  - Requiere PC (Linux/Windows) **solo una vez** para instalar SideStore y generar el archivo de emparejamiento; después SideStore re-firma desde el propio iPhone por Wi-Fi (automatizable con un Atajo).
  - **Límites asumidos de Apple ID gratuito:**
    1. Refresco obligatorio antes de **7 días**.
    2. Máximo **3 apps firmadas** simultáneas (SideStore ocupa 1 → **2 huecos** para apps propias).
    3. **Sin APNs (Push nativo de Apple)** en cuentas gratuitas → usar **notificaciones locales** programadas en el iPhone + avisos vía Orca/Telegram/ntfy.
    4. Para la otra persona: si tiene iPhone puede instalar el mismo `.ipa` con su propio SideStore, o usar la **web app en navegador** (misma cuenta y aislamiento por `user_id`).

### Complemento rápido — Web app + Atajos de iOS
- **Web app en navegador (Caddy HTTPS):** sirve como interfaz de escritorio (PC/Arch) y acceso inmediato sin instalación para la otra persona.
- **Atajos de iOS (Shortcuts) para WoL y Siri:** atajo nativo contra `POST https://<dominio>/api/control/wol` con token `admin` para botón en pantalla de bloqueo y voz con Siri.

---

## 4. Módulo de Control PC / Homelab (inspirado en `PluggedIn`, solo `admin`)
Aprovechando que el homelab corre 24/7 en la misma LAN y conectado por Tailscale:
- **Wake-on-LAN (`POST /api/control/wol`):** envía paquete mágico UDP a la MAC del `pc-principal` desde la LAN del homelab y comprueba si responde (ping/SSH/Tailscale) para mostrar estado `apagado / arrancando / encendido`.
- **Estado rápido (`GET /api/control/status`):** lectura segura de `/var/lib/homelab-estado/snapshot.json` (RAM, CPU, disco, temp, contenedores) + estado online del PC principal.
- **Controles cotidianos (Fase 2–3, siempre con confirmación y auditoría):** acciones acotadas en lista blanca (ej. suspender/apagar PC por SSH, reiniciar servicios concretos), y más adelante visor ligero de archivos o terminal web opcional si se decide activarlo.
- **Seguridad:** nunca ejecución arbitraria de comandos desde la web; lista blanca estricta, token/sesión `admin`, rate-limiting y registro de auditoría en SQLite.

---

## 5. Modelo de datos mínimo (SQLite)
- `users`: `id`, `username`, `password_hash`, `role` (`admin`|`user`), `ai_daily_limit`, `created_at`
- `subscriptions`: `id`, `user_id`, `name`, `logo_slug`, `domain`, `amount_original`, `currency`, `amount_eur`, `billing_cycle` (`monthly`|`yearly`|`weekly`|`custom`), `billing_day`, `next_charge_date`, `remind_days_before`, `source` (`manual`|`email`), `active`, `notes`, `created_at`
- `reminders`: `id`, `user_id`, `subscription_id` (nullable), `text`, `due_at`, `done`, `show_in_feed`, `priority`, `created_at`
- `api_tokens`: `id`, `user_id`, `name`, `scope` (`mcp`|`feed`|`wol`), `token_hash`, `last_used_at`, `created_at`
- `ai_usage`: `id`, `user_id`, `date_ymd`, `count`
- `control_audit`: `id`, `user_id`, `action`, `target`, `result`, `created_at`

---

## 6. Superficie API REST y MCP

### API REST (ejemplos clave)
- Auth: `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
- Recordatorios & Feed: `GET/POST/PATCH/DELETE /api/reminders`, `GET /api/feed/text` (token `feed`, texto único para Mado/Arch/Wallpaper)
- Suscripciones: `GET/POST/PATCH/DELETE /api/subscriptions`, `GET /api/subscriptions/calendar?month=YYYY-MM`, `GET /api/subscriptions/summary`
- Importación correo: `POST /api/subscriptions/import/preview`, `POST /api/subscriptions/import/confirm`
- IA web app: `POST /api/ai/ask` (OpenAI-compatible + fallback `429` + límite diario)
- Control (`admin` only): `POST /api/control/wol`, `GET /api/control/status`

### Servidor MCP (token ligado solo al `user_id` del dueño)
Tools iniciales (ligeras, sin GPU ni estado):
1. `list_subscriptions`
2. `get_monthly_summary_eur`
3. `get_upcoming_charges(days)`
4. `add_or_update_subscription`
5. `list_reminders` / `create_reminder`
6. `wake_pc` (opcional, si el dueño quiere pedirle a Orca que encienda el PC por voz/chat)

---

## 7. Hoja de ruta por fases (pendiente de luz verde)

1. **Fase 1 — Backend + Sistema de usuarios + Base del cliente iOS nativo (SideStore) y Web:**
   - Backend + SQLite (`users` con alta solo por `admin`, `subscriptions`, `reminders`, `api_tokens`) con login y aislamiento por `user_id`.
   - Cliente **iOS nativo** (Expo/React Native o SwiftUI) con pipeline de build `.ipa` sin Mac (**GitHub Actions `macos-latest`** / **EAS Build**) listo para instalar por **SideStore** + interfaz web básica.
   - **Calendario visual en espiral** en EUR con logos por fecha, total mensual y próximos cobros.
   - Endpoint de **texto único** (`/api/feed/text`) para Mado, Arch y Wallpaper Engine.
2. **Fase 2 — Capa IA (0 €) + Importación Gmail + Módulo WoL/Control:**
   - `/api/ai/ask` OpenAI-compatible con fallback automático en `429` y tope diario.
   - Asistente de importación del último año de recibos/facturas con pantalla de confirmación manual.
   - Módulo `control` solo `admin`: **WoL hacia `pc-principal`**, estado del PC/homelab y **Atajo de iOS** para Siri/pantalla de bloqueo.
   - Notificaciones locales programadas en iOS para avisos de cobro.
3. **Fase 3 — Orca + MCP + Bot dedicado:**
   - Servidor MCP fino ligado al `user_id` del dueño.
   - Alta del bot nuevo en Orca conectado a ese MCP (`orca bot tools add`) + webhooks proactivos antes de renovaciones.

---

## 8. Decisiones mínimas pendientes para arrancar Fase 1
1. **Stack del proyecto:** FastAPI (Python) + frontend Vite/React/TS, o todo en TypeScript (Node/Hono/Next + React), más cliente iOS nativo (SwiftUI vs Expo + extensión `WidgetKit` en Swift).
2. **Acceso externo para la otra persona:** Tailscale compartido vs subdominio en Caddy con login robusto (+ rate-limit/Fail2ban).
3. **MAC del `pc-principal` y verificación de WoL en BIOS/NIC** (para Fase 2).

---

## 9. Ideas futuras / Backlog (inspiración tipo Neto, sin conectar bancos)
- **Widgets nativos en pantalla de inicio de iPhone (`WidgetKit`):** resumen mensual en EUR, próximos cobros y recordatorios clave (consume 2 de los 10 App IDs semanales de Apple ID gratuito en SideStore; requiere extensión en Swift).
- **Registro automático de pagos sin PSD2:**
  - **Apple Pay (iPhone):** automatización nativa de Atajos (`Transacción de Wallet`) enviando `importe + comercio + fecha` a un endpoint del homelab (cubre pagos presenciales con tarjeta del Santander en Apple Pay).
  - **PayPal / Banco Santander / compras online:** iOS no permite leer notificaciones push de otras apps; alternativa limpia mediante filtro de Gmail sobre correos de aviso de PayPal/Santander (etiqueta dedicada `finanzas-auto`) parseados por el homelab sin credenciales bancarias.
- **Accesos rápidos y escáner de tickets:** doble toque trasero (Back Tap), Siri y envío de foto/captura de ticket o notificación a `/api/ai/ask` (con visión a 0 € en Gemini AI Studio gratis) para extraer comercio, importe y fecha.
