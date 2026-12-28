# Arquitectura y Plan Maestro — Kairos *(nombre provisional)*

> **Estado:** Implementación del monorepo TypeScript (`@kairos/shared`, `@kairos/api`, `@kairos/web`, `@kairos/mcp`, `apps/mobile`) e infraestructura de homelab lista para despliegue.

---

## 1. Visión general
**Kairos** unifica en un **único backend ligero self-hosted en el homelab** (detrás de Caddy HTTPS y/o Cloudflare Tunnel) tres necesidades cotidianas que comparten infraestructura, usuarios y notificaciones, con acceso desde escritorio/web e iPhone (sin necesidad de Mac):

1. **Recordatorios y texto único (`reminders` + `feed`):** notas rápidas y recordatorios con un endpoint de texto único (`/api/feed/text`) visible en el notch de **Mado** (Windows 11), **Arch Linux**, **Wallpaper Engine** y móvil.
2. **Suscripciones y pagos mensuales (`subscriptions`):** calendario visual en espiral con logos por fecha, total mensual/anual en **EUR**, próximos cobros, recordatorios automáticos antes de cada cargo y alta asistida desde CSV/correo.
3. **Control remoto de PC y Homelab (`control`, solo rol `admin`, inspirado en `TimBlazic/PluggedIn`):** lanzar **Wake-on-LAN (WoL)** desde el homelab 24/7 hacia el PC principal en LAN, consultar estado del servidor/PC y ejecutar controles cotidianos seguros (sin exponerlo a otros usuarios).

---

## 2. Stack implementado (Monorepo TypeScript)

- **Workspace raíz (`package.json`):** npm workspaces con TypeScript estricto (`tsconfig.base.json`).
- **`packages/shared` (`@kairos/shared`):** esquemas Zod, tipos compartidos (`Subscription`, `Reminder`, `UserPublic`, `ApiTokenPublic`, etc.) y lógica financiera/feed común.
- **`apps/api` (`@kairos/api`):** **Hono** sobre **Node 24** con **`node:sqlite`** nativo (sin dependencias nativas pesadas), sirviendo tanto la API REST como el bundle estático de `apps/web` desde el mismo contenedor en el puerto `3080`.
- **`apps/web` (`@kairos/web`):** **React + Vite + TypeScript** con calendario en espiral, gestión de recordatorios, asistente de importación, chat IA y panel de control/administración.
- **`apps/mobile`:** **Expo (React Native + TypeScript)** orientado a compilación `.ipa` en la nube sin Mac (GitHub Actions `macos-latest` / EAS Build) e instalación en iPhone con **SideStore** (0 €).
- **`apps/mcp` (`@kairos/mcp`):** servidor MCP fino sobre `StdioServerTransport` (`@modelcontextprotocol/sdk`) que consume la API REST de Kairos con `KAIROS_MCP_TOKEN`.

---

## 3. Seguridad y persistencia en el homelab

### Persistencia
- Toda la base de datos SQLite y estado persistente vive en **`/srv/datos/kairos`** en el host (montado en `/data` dentro del contenedor, `DATA_DIR=/data`).
- El snapshot del homelab se monta en modo solo lectura desde `/var/lib/homelab-estado/snapshot.json:ro`.

### Capas de seguridad
1. **Autenticación y roles (`admin` / `user`):**
   - Hashing de contraseñas con **`scrypt`** y soporte **TOTP (2FA)** para proteger especialmente la cuenta `admin`.
   - Aislamiento estricto por `user_id` en todas las tablas (`subscriptions`, `reminders`, `ai_usage`, `api_tokens`).
   - El módulo `control` es **exclusivo de `admin`** (bloqueado en backend y oculto en UI para `user`).
2. **Contenedor endurecido (`Dockerfile` + `docker-compose.yml`):**
   - Imagen multi-stage `node:24-slim`, ejecución como usuario no-root `kairos` (`uid 1001`), `security_opt: [no-new-privileges:true]` y `HEALTHCHECK` en `http://127.0.0.1:3080/api/health`.
   - `network_mode: host` para que los paquetes mágicos UDP de Wake-on-LAN alcancen la LAN física (`WOL_BROADCAST_IP`).
3. **Caddy LAN-only para rutas sensibles (`infra/Caddyfile.example`):**
   - Cabeceras HTTPS (`Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).
   - Matcher `@public_blocked`: cualquier petición fuera de `192.168.0.0/16`, `10.0.0.0/8`, `100.64.0.0/10` (Tailscale) o `localhost` hacia `/api/control/*` o `/api/mcp/*` recibe **`403 Forbidden`**.
4. **Exposición externa opcional con Cloudflare Tunnel (`infra/cloudflare-tunnel.md`):**
   - Acceso para la otra persona y para iPhone fuera de casa con **0 puertos abiertos** en el router, más reglas WAF opcionales por país y bloqueo redundante de `/api/control/*` y `/api/mcp/*`.

---

## 4. Capa IA (0 € en API) y MCP para Orca

### IA en la web app (`/api/ai/ask`)
- Cliente genérico **OpenAI-compatible** configurado por `.env` (`AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`).
- **Fallback automático** ante `429` o error hacia un proveedor secundario (`AI_FALLBACK_*`), pensado para combinar capa gratuita en nube (Gemini AI Studio / OpenCode Go) con **Ollama local pequeño (3B–4B) y `keep_alive=1m`** en la RTX 3050 de 4 GB (libera VRAM al minuto).
- Tope diario de consultas por usuario (`ai_daily_limit`) y payload mínimo (< 2 KB) con solo los datos del usuario logueado.

### Servidor MCP fino (`apps/mcp`)
Token personal ligado exclusivamente al `user_id` del dueño (`KAIROS_MCP_TOKEN`), listo para conectar a un bot dedicado en Orca (`infra/orca-mcp-setup.md`). Expone 7 herramientas:
1. `list_subscriptions` (filtro opcional `status`)
2. `get_monthly_summary_eur`
3. `get_upcoming_charges` (`days`, por defecto 14)
4. `add_or_update_subscription` (crea o actualiza por `id`)
5. `list_reminders` (`include_done` opcional)
6. `create_reminder` (`text`, `due_at`, `priority`, `show_in_feed`)
7. `wake_pc` (`POST /api/control/wol`)

---

## 5. Estrategia iPhone sin Mac (SideStore + Atajos)

- **App nativa (`apps/mobile`):** Expo/React Native compilado en la nube (GitHub Actions `macos-latest` / EAS Build) e instalado con **SideStore** (0 €).
  - Límites asumidos de Apple ID gratuito: refresco cada 7 días (automatizable por Wi-Fi), 2 huecos de app propios junto a SideStore, notificaciones locales en lugar de APNs.
- **Atajo de iOS para WoL (`infra/ios-shortcut-wol.md`):** llama a `POST /api/control/wol` con token `wol` para botón en pantalla de bloqueo y comando de Siri.
- **Web app en navegador:** acceso inmediato en escritorio (Arch/Windows) y para la otra persona sin instalación.

---

## 6. Modelo de datos (SQLite en `/srv/datos/kairos`)
- `users`: `id`, `username`, `password_hash`, `role` (`admin`|`user`), `totp_secret`, `totp_enabled`, `ai_daily_limit`, `active`, `created_at`
- `subscriptions`: `id`, `user_id`, `name`, `logo_slug`, `domain`, `color`, `category`, `amount_original`, `currency`, `amount_eur`, `billing_cycle`, `custom_interval_days`, `billing_day`, `next_charge_date`, `remind_days_before`, `source`, `status`, `notes`, `last_notified_for_date`, `created_at`, `updated_at`
- `reminders`: `id`, `user_id`, `subscription_id`, `text`, `due_at`, `done`, `show_in_feed`, `priority`, `created_at`, `updated_at`
- `api_tokens`: `id`, `user_id`, `name`, `scope` (`feed`|`mcp`|`wol`|`full`), `prefix`, `token_hash`, `last_used_at`, `created_at`
- `ai_usage`: `id`, `user_id`, `date_ymd`, `count`
- `control_audit`: `id`, `user_id`, `action`, `target`, `result`, `created_at`

---

## 7. Ideas futuras / Backlog
- **Dual-boot inteligente (Arch por defecto + salto one-shot a Windows):**
  - Mantener **Arch Linux** como sistema operativo por defecto en el PC principal.
  - Añadir una acción futura en el módulo `control` (`admin`, lista blanca auditada vía SSH) para lanzar un reinicio **one-shot hacia Windows** (por ejemplo mediante `efibootmgr --bootnext <WindowsBootNum>` o `grub-reboot`) cuando se necesite arrancar Windows puntualmente desde el móvil o desde Kairos, volviendo automáticamente a Arch en el siguiente reinicio.
- **Widgets nativos en iOS (`WidgetKit`):** resumen mensual en EUR, próximos cobros y recordatorios clave en pantalla de inicio.
- **Registro automático de pagos sin PSD2:**
  - **Apple Pay (iPhone):** automatización de Atajos (`Transacción de Wallet`) enviando comercio/importe/fecha a Kairos.
  - **PayPal / Banco Santander / compras online:** filtro de Gmail con etiqueta dedicada parseado sin credenciales bancarias.
- **Escáner de tickets:** envío de foto/captura a `/api/ai/ask` (visión a 0 € en Gemini AI Studio) para extraer comercio, importe y fecha.
