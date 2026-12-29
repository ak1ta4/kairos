# Arquitectura y Plan Maestro — Kairos

> **Estado:** Producción / Homelab 24/7. Monorepo TypeScript completo (`@kairos/shared`, `@kairos/api`, `@kairos/web`, `@kairos/mcp`, `apps/mobile`), auditoría de seguridad y fiabilidad documentada en [`docs/AUDITORIA.md`](./AUDITORIA.md).

---

## 1. Visión general e identidad

**Kairos** unifica en un **único backend ligero self-hosted en el homelab** (detrás de Caddy HTTPS y/o Cloudflare Tunnel) cuatro necesidades cotidianas que comparten infraestructura, usuarios, caché y avisos, con acceso desde escritorio/web e iPhone nativo (sin necesidad de Mac):

1. **Control remoto de PC y Homelab (`control`, exclusivo rol `admin`):** telemetría en vivo desde `/var/lib/homelab-estado/snapshot.json` (anillos de apertura CPU/RAM/Temp, discos, GPU, seguridad Wazuh/Suricata/ClamAV/Fail2ban), accesos rápidos reordenables sincronizados (`servicios.json` + `/api/preferences`), **Wake-on-LAN (WoL)** UDP en LAN, gestión de contenedores Docker vía socket Unix (`homelab-panel-ayudante`) y control remoto de **Motor Tintero** sin SSH (`tintero-agent`).
2. **Módulo `Dispositivos` (`devices`, exclusivo rol `admin`):** inspirado en **`TimBlazic/PluggedIn`** + terminal segura estilo **Termius** sobre `/api/devices/*`. Ofrece vista limpia de equipos (`Homelab` · Debian y `PC Principal` · Arch), titular dinámico (`"X encendidos · Y dormidos"`), acciones rápidas (`Terminal`, `Pantalla / Moonlight`, `IA / GPU`, `Energía / Wake`), métricas `hairline`, snippets guardados y **terminal remota con Step-up TOTP 2FA anti-replay (`totp_last_step`) y sesiones efímeras de 15 min**.
3. **Suscripciones y gastos rápidos en EUR (`subscriptions` + `expenses`):** calendario de escritorio encuadernado con espiral metálica y más de 35 iconos de marca curados, totales mensuales/anuales en EUR, alta con presets en 1 toque, importador CSV/correos y registro instantáneo de **gastos rápidos** (texto libre `"Mercadona 23,40"`, chips rápidos, automatización **Apple Pay** y **Doble toque trasero**).
4. **Recordatorios, nota fijada y feed de texto único (`reminders` + `note` + `feed`, exclusivo rol `admin`):** nota única fijada (`GET/PUT /api/note`) + recordatorios con prioridad y renovaciones próximas combinados en `/api/feed/text` con **`ETag` / `304 Not Modified`** para el notch de **Mado** (Windows 11), **Quickshell** (Arch Linux), **Wallpaper Engine** y móvil.
5. **Asistente IA e integración MCP (`ai` + `apps/mcp`):** `/api/ai/ask` y `/api/ai/status` mediante cliente OpenAI-compatible preparado para **Vercel AI Gateway ($5/mes con DeepSeek)** o Gemini / OpenCode Go (sin cargar IA local en la GPU del homelab), más servidor MCP fino de **9 herramientas** para Orca.

### Identidad visual unificada (Web + iPhone)
- **Modo oscuro:** fondo degradado atmosférico gris pizarra (`#26262B → #17171B → #0E0E11`) con matiz cálido superior ultra-sutil (`rgba(254,128,25,0.05)`), tarjetas carbón mate (`rgba(30,30,36,0.78)`) con bordes `hairline` y acento **Gruvbox Orange** (`#FE8019`, apoyado por `#FABD2F`, `#B8BB26`, `#FB4934` y `#8EC07C`).
- **Modo claro:** superficie limpia estilo papel Apple (`#F5F5F7` / `#FFFFFF`) con acento naranja cálido (`#D65D0E`).
- **Fluidez en iPhone (120 Hz):** `react-native-reanimated` con gota líquida deslizante en la barra inferior, anillos de apertura animados con física de muelle, barras de progreso animadas y paginador horizontal táctil `Resumen ↔ Contenedores ↔ Seguridad` sincronizado 1:1 con el dedo.

---

## 2. Stack implementado (Monorepo TypeScript)

| Paquete / App | Tecnología | Responsabilidad |
| --- | --- | --- |
| `packages/shared` (`@kairos/shared`) | TypeScript + Zod | Esquemas de validación, tipos (`Subscription`, `QuickExpense`, `QuickNote`, `UserPreferences`, `AiStatusResponse`, `TokenScope`), cálculos EUR/calendario y constructor de `/api/feed/text` |
| `apps/api` (`@kairos/api`) | Node 24 + Hono + `node:sqlite` | API REST, auth (`scrypt` + TOTP + sesiones/tokens), SQLite WAL en `/srv/datos/kairos`, gastos rápidos, preferencias, WoL, ayudante Docker, `tintero-agent`, IA y servicio del bundle estático web en `:3080` |
| `apps/web` (`@kairos/web`) | React + Vite + Tailwind + TypeScript | Web app responsiva en paridad visual/funcional con iOS: Homelab con accesos reordenables, calendario en espiral + gastos rápidos, avisos en 3 bloques, chat IA con estado en vivo y ajustes |
| `apps/mobile` | Expo (React Native + Reanimated + TypeScript) | App iOS nativa compilable en la nube sin Mac (GitHub Actions `macos-latest` / EAS Build) para **SideStore** (0 €), caché offline (`AsyncStorage`), `SecureStore` y notificaciones locales |
| `apps/mcp` (`@kairos/mcp`) | `@modelcontextprotocol/sdk` (stdio) | Servidor MCP fino con **9 herramientas** sobre la API REST de Kairos usando `KAIROS_MCP_TOKEN` |
| `infra/tintero-agent` | Node 24 (0 dependencias) + systemd user | Agente HTTP ligero (`:8086`) con Bearer token en tiempo constante para arrancar/parar `tintero.service` sin claves SSH |

---

## 3. Arquitectura de red, seguridad y despliegue 24/7

### Despliegue Docker en el homelab (`Dockerfile` + `docker-compose.yml`)
- **Imagen multi-stage `node:24-slim`:** compila `@kairos/shared`, `@kairos/web` y `@kairos/api` en `builder`; la imagen `runtime` instala solo dependencias de producción y corre como usuario no-root `kairos` (`uid 1001`).
- **Endurecimiento del contenedor:** `security_opt: [no-new-privileges:true]`, `restart: unless-stopped`, `HEALTHCHECK` cada 30 s contra `http://127.0.0.1:3080/api/health`.
- **Red (`network_mode: host`):** necesaria para emitir paquetes mágicos UDP broadcast de Wake-on-LAN hacia la LAN física (`WOL_BROADCAST_IP:9`) y alcanzar `127.0.0.1:11434` (Ollama local) sin NAT adicional.
- **Volúmenes persistentes y solo lectura:**
  - `/srv/datos/kairos:/data` → base de datos SQLite (`kairos.sqlite` + `-wal`/`-shm`).
  - `/var/lib/homelab-estado/snapshot.json:/var/lib/homelab-estado/snapshot.json:ro` → telemetría del servidor.
  - `/home/orca/proyectos/homelab-debian-server/stacks/panel/servicios.json:/etc/kairos/servicios.json:ro` → catálogo de accesos del homelab.
  - *(Opcional para control de contenedores desde Docker)* `/run/homelab-panel-ayudante:/run/homelab-panel-ayudante` → socket Unix del demonio `homelab-panel-ayudante`.

### Capas de defensa en profundidad y Red Dividida
1. **Arquitectura de red dividida (Split Network):**
   - **Rol `admin` (100 % vía Tailscale / LAN):** acceso completo a `Homelab`, `Dispositivos`, Terminal estilo Termius (con Step-up TOTP 2FA), `Pagos`, `Avisos`, `IA`, `Ajustes` y servidor `MCP`.
   - **Usuario secundario (`user`, subdominio público en Caddy / Cloudflare):** allowlist estricto limitado exclusivamente a **`Pagos` (`/api/subscriptions/*`, `/api/expenses/*`) + `IA` (`/api/ai/*`) + `Ajustes` (`/api/auth/*`)**, sin acceso a Homelab, Dispositivos, Terminal, Avisos ni Notas (`403 Forbidden` en backend y bloqueo perimetral en Caddy/Cloudflare).
   - **Bloqueo a 1 único dispositivo aprobado (`max_devices = 1`):** cada cliente web/móvil persiste un `kairos_device_id` estable y lo envía en `POST /api/auth/login`. Si una cuenta `user` intenta iniciar sesión desde un segundo dispositivo distinto, el backend rechaza el acceso con `403` hasta que el `admin` pulse **"Revocar dispositivo"** (`DELETE /api/users/:id/sessions`) en Ajustes.
2. **Autenticación, TOTP anti-replay y sesiones:**
   - Contraseñas hasheadas con `scrypt` (sal aleatoria de 16 bytes, clave de 64 bytes, comparación `timingSafeEqual`).
   - **TOTP (RFC 6238, SHA-1, 6 dígitos, 30 s) con protección anti-replay (`totp_last_step`):** cada código verificado persiste su paso temporal y rechaza cualquier reutilización en la misma ventana.
   - **Terminal remota estilo Termius:** requiere desbloqueo Step-up 2FA (TOTP o contraseña si 2FA está inactivo) en `POST /api/devices/terminal/unlock`, emitiendo un `terminal_token` efímero (hash SHA-256 en memoria, TTL deslizante de **15 minutos**) con auditoría en `control_audit` y snippets en `terminal_snippets`.
   - Sesiones opacas de 30 días almacenadas como `SHA-256` en SQLite con `device_id` / `device_label`; cookie `HttpOnly` + `SameSite=Lax` + `Secure` gobernable mediante `COOKIE_SECURE`.
   - Limitador de intentos de login en memoria con backoff exponencial acotado (máx. 5.000 entradas).
3. **Aislamiento multiusuario y mínimo privilegio:**
   - Todas las consultas de `subscriptions`, `expenses`, `reminders`, `quick_notes`, `user_preferences`, `api_tokens` y `ai_usage` filtran estrictamente por `user_id`.
   - **Tokens API por scope (`feed` | `mcp` | `wol` | `expense` | `full`):**
     - `feed`: lectura de `/api/feed/text` y `/api/note`.
     - `expense`: solo escritura en `POST /api/expenses/quick` (Apple Pay / Back Tap).
     - `wol`: Wake-on-LAN y estado básico (solo `admin`).
     - `mcp`: herramientas del bot personal de Orca ligadas al dueño.
     - `full`: acceso completo de usuario.
   - Los módulos `/api/control/*`, `/api/devices/*`, `/api/reminders/*`, `/api/note` y `/api/feed/*` exigen rol `admin` en backend y están ocultos en clientes para rol `user`.
4. **Control del homelab sin exponer Docker socket ni SSH:**
   - Contenedores: validación estricta del nombre (`^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$`) y lista blanca de acciones (`start|stop|restart`) delegadas al socket Unix `homelab-panel-ayudante`, con auditoría en `control_audit`.
   - Tintero: comunicación HTTP + Bearer token (`timingSafeEqual`) hacia `tintero-agent` (`:8086`), con fallback automático a WoL si el PC principal está apagado al solicitar `start`.
5. **Perímetro Caddy y Cloudflare Tunnel:**
   - **Caddy (`infra/Caddyfile.example`):** HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy` y regla `@public_blocked` que devuelve `403 Forbidden` a tráfico público (fuera de RFC1918 / `100.64.0.0/10` Tailscale / `localhost`, o con cabecera `CF-Connecting-IP`) hacia `/api/control/*`, `/api/devices/*`, `/api/reminders/*`, `/api/note`, `/api/feed/*`, `/api/mcp/*` y `/api/users/*`.
   - **Cloudflare Tunnel (`infra/cloudflare-tunnel.md`):** 0 puertos abiertos en el router + reglas WAF bloqueando rutas administrativas desde Internet (mientras `/api/expenses/quick` sigue disponible en 4G/5G para Apple Pay).

---

## 4. Capa IA (Vercel AI Gateway / OpenAI-compatible) y Servidor MCP (9 herramientas)

### Asistente IA (`/api/ai/ask` y `GET /api/ai/status`)
- **Proveedor principal cloud ligero (sin IA local en la GPU del homelab):** cliente OpenAI-compatible preparado para **Vercel AI Gateway ($5/mes con DeepSeek)**, **Gemini AI Studio** o **OpenCode Go** mediante `AI_BASE_URL`, `AI_API_KEY` y `AI_MODEL`, manteniendo la GPU del homelab libre para cargas dedicadas.
- **Contexto compacto (< 2,5 KB) aislado por usuario:** incluye suscripciones activas, gastos rápidos del mes en curso (total + últimos 10) y —únicamente si el usuario es `admin`— recordatorios pendientes, nota fijada y un resumen de 5 líneas del estado del homelab (RAM, discos, GPU y contenedores).
- **Cuota diaria por usuario:** contador en `ai_usage` (`ai_daily_limit`).

### Servidor MCP fino (`apps/mcp`) — 9 herramientas
Conectado por stdio a Orca con `KAIROS_MCP_TOKEN` y timeout de 15 s por petición:
1. `list_subscriptions` — lista suscripciones del dueño (filtro opcional `status`).
2. `get_monthly_summary_eur` — resumen mensual/anual en EUR y desglose por categoría.
3. `get_upcoming_charges` — cobros activos/trial en los próximos `days` días (por defecto 14).
4. `add_or_update_subscription` — crea (sin `id`) o actualiza (con `id`) una suscripción.
5. `list_reminders` — lista recordatorios (con `include_done` opcional).
6. `create_reminder` — crea un recordatorio con prioridad y bandera `show_in_feed`.
7. `wake_pc` — dispara Wake-on-LAN (`POST /api/control/wol`, solo `admin`).
8. `add_quick_expense` — registra un gasto rápido vía texto libre (`"Mercadona 23,40"`) o campos estructurados (`merchant` + `amount`) en `POST /api/expenses/quick`.
9. `get_or_set_quick_note` — lee (`GET /api/note`) o actualiza (`PUT /api/note`) la nota única fijada para Mado y Arch.

---

## 5. Estrategia iPhone sin Mac (SideStore + Atajos)

- **App nativa (`apps/mobile`):** compilación `.ipa` en la nube (GitHub Actions `macos-latest` / EAS Build) e instalación en iPhone con **SideStore** (0 €).
  - Límites asumidos de Apple ID gratuito: refresco cada 7 días (automatizable por Wi-Fi), notificaciones locales en lugar de APNs.
- **Atajos de iOS incluidos:**
  - **Wake-on-LAN (`infra/ios-shortcut-wol.md`):** pantalla de bloqueo y Siri con token `wol`.
  - **Apple Pay + Doble toque trasero (`infra/ios-shortcut-apple-pay.md`):** `Transacción de Wallet` (automático en 0 toques) y `Back Tap` (texto libre en 2 s) con token de mínimo privilegio `expense`.

---

## 6. Modelo de datos (SQLite WAL en `/srv/datos/kairos/kairos.sqlite`)

Configurado con `PRAGMA journal_mode = WAL`, `busy_timeout = 5000`, `synchronous = NORMAL` y `foreign_keys = ON`:

- `users`: `id`, `username`, `password_hash`, `role` (`admin`|`user`), `totp_secret`, `totp_enabled`, `totp_last_step`, `max_devices`, `ai_daily_limit`, `active`, `created_at`
- `sessions`: `id`, `user_id`, `token_hash`, `device_id`, `device_label`, `expires_at`, `created_at`
- `terminal_snippets`: `id`, `user_id`, `device_id`, `name`, `command`, `created_at`
- `subscriptions`: `id`, `user_id`, `name`, `logo_slug`, `domain`, `color`, `category`, `amount_original`, `currency`, `amount_eur`, `billing_cycle`, `custom_interval_days`, `billing_day`, `next_charge_date`, `remind_days_before`, `source`, `status`, `notes`, `last_notified_for_date`, `created_at`, `updated_at`
- `expenses`: `id`, `user_id`, `merchant`, `amount_original`, `currency`, `amount_eur`, `category`, `expense_date`, `source` (`manual`|`apple_pay`|`shortcut`|`ai`), `notes`, `created_at`
- `reminders`: `id`, `user_id`, `subscription_id`, `text`, `due_at`, `done`, `show_in_feed`, `priority`, `created_at`, `updated_at`
- `quick_notes`: `user_id` (PK), `text`, `pinned`, `updated_at`
- `user_preferences`: `user_id` (PK), `shortcut_order` (JSON), `pinned_shortcuts` (JSON), `updated_at`
- `api_tokens`: `id`, `user_id`, `name`, `scope` (`feed`|`mcp`|`wol`|`expense`|`full`), `prefix`, `token_hash`, `last_used_at`, `created_at`
- `ai_usage`: `id`, `user_id`, `date_ymd`, `count` (`UNIQUE(user_id, date_ymd)`)
- `control_audit`: `id`, `user_id`, `action`, `target`, `result`, `created_at`

---

## 7. Mejoras recomendadas al plan (revisión arquitectónica)

Tras auditar la implementación completa ([`docs/AUDITORIA.md`](./AUDITORIA.md)), estas son las **6 mejoras de mayor retorno** recomendadas para las próximas iteraciones de Kairos, ordenadas por impacto en resiliencia, seguridad y experiencia diaria:

### 1. Copias de seguridad automáticas de SQLite con `.backup` en `/srv/datos/copias` *(Prioridad P0 — Fiabilidad)*
- **Por qué:** SQLite en modo WAL reparte escrituras recientes entre `kairos.sqlite` y `kairos.sqlite-wal`. Un `cp` tradicional o rsync sin pausa puede generar una copia corrupta.
- **Propuesta concreta:** añadir un `systemd timer` diario (04:15 UTC) en el host homelab que ejecute:
  ```bash
  sqlite3 /srv/datos/kairos/kairos.sqlite ".backup '/srv/datos/copias/kairos/kairos-$(date +%F).sqlite'"
  sqlite3 "/srv/datos/copias/kairos/kairos-$(date +%F).sqlite" "PRAGMA integrity_check;"
  ```
  con rotación automática (14 copias diarias + 4 semanales) y alerta en `snapshot.json` si el último backup tiene más de 36 horas.

### 2. Protección anti-replay TOTP y códigos de recuperación *(Prioridad P0 — Seguridad)*
- **Por qué:** Actualmente `verifyTotpCode()` valida la ventana `[-1, 0, +1]` (90 s) sin recordar el último paso temporal usado, permitiendo reutilizar un código interceptado durante ese intervalo (RFC 6238 §5.2).
- **Propuesta concreta:** añadir la columna `totp_last_step INTEGER` en `users`, devolver el `matchedStep` desde `verifyTotpCode()` y rechazar cualquier `matchedStep <= user.totp_last_step`, actualizando el valor de forma atómica al autenticar. Complementar con 8 códigos de recuperación de un solo uso almacenados con `scrypt`/`SHA-256` para evitar bloqueos si cambias de iPhone.

### 3. Extensión nativa `WidgetKit` en Swift para SideStore *(Prioridad P1 — UX iPhone)*
- **Por qué:** El valor de Kairos se multiplica cuando el total restante del mes, el próximo cobro y la nota fijada están visibles sin desbloquear la app.
- **Propuesta concreta:** añadir un target `WidgetExtension` en el workflow de compilación macOS (plugin Expo / `expo-apple-targets` o módulo Swift ligero), compartiendo un contenedor `App Group` (`group.com.akit4.kairos`) donde la app sincroniza el token `feed` y el resumen; el `TimelineProvider` consulta `/api/feed/text` y `/api/subscriptions/summary` con `If-None-Match` cada 30–60 min consumiendo batería despreciable (respetando el límite de 2 App IDs de SideStore si se unifica bajo el bundle principal o al renovar cuenta).

### 4. Scripts cliente oficiales para Mado (Windows 11) y Quickshell (Arch Linux) *(Prioridad P1 — Ecosistema escritorio)*
- **Por qué:** El backend ya ofrece `GET /api/feed/text?format=text` con `ETag` débil y `304 Not Modified`, pero falta empaquetar los clientes mínimos en `infra/clients/`.
- **Propuesta concreta:** publicar dos scripts sin dependencias pesadas:
  - **Arch Linux / Quickshell:** módulo QML / script `curl` con `--etag-compare` y `--etag-save` hacia `~/.cache/kairos-feed.etag` cada 45 s, con fallback silencioso al último texto cacheado si cae la red y atajo de teclado para editar `PUT /api/note` desde un launcher (`rofi`/`walker`).
  - **Windows 11 / Mado Notch:** tarea PowerShell/pequeño helper que persiste el `ETag`, escribe el texto plano actualizado solo cuando recibe `200 OK` y omite escrituras en disco cuando recibe `304`.

### 5. Política Cloudflare Tunnel Zero Trust Access + WAF granular *(Prioridad P1 — Perímetro)*
- **Por qué:** Exponer Kairos por Cloudflare Tunnel sin una política de Access delega toda la protección perimetral a la aplicación. Además, el tráfico que entra vía `cloudflared` local puede confundir `remote_ip` en Caddy si `cloudflared` apunta a `127.0.0.1` sin validar cabeceras de origen.
- **Propuesta concreta:**
  - En Cloudflare WAF: bloquear explícitamente `/api/control/*`, `/api/mcp/*` y `/api/users/*` para cualquier petición externa.
  - En Cloudflare Access: proteger la web app (`kairos.tudominio.com/*`) con política Zero Trust (Allow por correo de los 2 usuarios) y definir una regla **Bypass** acotada exclusivamente a `POST /api/expenses/quick` (protegido por token Bearer `expense` + rate limit por IP en Cloudflare) para que Apple Pay funcione desde cualquier comercio en 4G/5G sin prompts interactivos.

### 6. Parser automatizado de Gmail con etiqueta `finanzas-auto` *(Prioridad P2 — Automatización financiera)*
- **Por qué:** Apple Pay cubre compras presenciales y móvil, pero compras online (PayPal, Amazon, Banco Santander, recibos domiciliados) siguen llegando por correo.
- **Propuesta concreta:** sin usar PSD2 ni credenciales bancarias, crear un filtro en Gmail que etiquete correos de confirmación como `finanzas-auto` y ejecutar un pequeño worker (Google Apps Script o cron IMAP de solo lectura en el homelab) que envíe los correos nuevos a un endpoint `POST /api/expenses/ingest-email` con deduplicación por `Message-ID` en SQLite, extrayendo comercio/importe/moneda con reglas deterministas (y Ollama `qwen3:4b` como fallback de parseo) hacia una bandeja de confirmación rápida en Kairos.

### 7. Backlog técnico adicional
- **Dual-boot one-shot Arch → Windows:** acción `admin` en `/api/control` delegada a un micro-agente systemd acotado en el PC (sin SSH root) que ejecute únicamente `efibootmgr --bootnext <WindowsBootNum>` y reinicio controlado, regresando a Arch en el siguiente arranque.
- **Escáner de tickets con visión a 0 €:** envío de foto desde iPhone a `/api/ai/ask` usando Gemini AI Studio free tier multimodal para pre-rellenar el modal de gasto rápido.
- **Caducidad y limpieza periódica de sesiones:** tarea ligera al arranque / cada 24 h en `apps/api` ejecutando `DELETE FROM sessions WHERE expires_at < datetime('now')` y retención de `control_audit` a los últimos 1.000 eventos.

### 8. Endurecimiento de tránsito para producción (TLS / `wss://` / WebSocket Terminal) *(Prioridad P0 — Producción)*
- **Contexto actual (pruebas):** contraseñas con `scrypt`, tokens y `terminal_token` hasheados con `SHA-256`, TOTP RFC 6238 con anti-replay, SSHv2 cifrado (`ed25519` restringido a `127.0.0.1,::1` + Google Authenticator PAM) y túnel WireGuard en Tailscale (`100.114.132.124`). Sin embargo, en modo pruebas LAN (`192.168.1.46:3080`), el tramo iPhone → Homelab usa `http://` / `ws://` sin TLS y el `terminal_token` viaja en query string (`?token=...`).
- **Pendiente al pasar a producción:**
  1. **TLS obligatorio (`https://` + `wss://`):** servir Kairos detrás de **Caddy con TLS** o **`tailscale serve` HTTPS** (certificado válido automático en la tailnet) y activar `COOKIE_SECURE=true` en `.env`.
  2. **Handshake de autenticación en WebSocket sin query string:** mover `terminal_token` fuera de `?token=...` al primer mensaje JSON `{ type: 'auth', token, device }` tras abrir el WebSocket (o cabecera `Sec-WebSocket-Protocol`), evitando que aparezca nunca en logs de proxies HTTP.
  3. **Acceso exclusivo por Tailscale para `admin`:** usar la URL HTTPS de Tailscale en el iPhone/iPad para que todo el tráfico (incluyendo terminal PTY y gestor de archivos) vaya doblemente cifrado (TLS + WireGuard).
