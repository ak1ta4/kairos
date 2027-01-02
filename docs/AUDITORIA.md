# Auditoría de Seguridad, Calidad, Rendimiento y Fiabilidad — Avalon

Este informe describe la revisión histórica. Para el estado de producción del 31 de diciembre de 2026, consultar [cifrado, copias y reversión](SEGURIDAD_Y_ROLLBACK.md). Las recomendaciones antiguas sobre SQLite convencional, cookies HTTP y AsyncStorage han quedado sustituidas.

**Fecha:** 2026-12-28
**Alcance auditado:** `apps/api/src/*`, `apps/web/src/*`, `apps/mobile/src/*`, `apps/mcp/src/index.ts`, `packages/shared/src/*`, `Dockerfile`, `docker-compose.yml`, `infra/Caddyfile.example`, `infra/cloudflare-tunnel.md`, `infra/tintero-agent/*`.

---

## 1. Resumen ejecutivo

La arquitectura general de **Avalon** presenta una base sólida y bien acotada: aislamiento estricto por `user_id` en SQLite con sentencias preparadas, contraseñas con `scrypt`, tokens hasheados en `SHA-256`, contenedor Docker no-root (`uid 1001`) y control del homelab sin exponer `/var/run/docker.sock` ni claves SSH.

Durante esta auditoría se detectaron **7 hallazgos de severidad Alta/Media-Alta** en seguridad y tiempo de ejecución que fueron **reportados y corregidos en esta misma iteración**, más varios **riesgos residuales de severidad Media/Baja** documentados con mitigaciones concretas para las próximas iteraciones.

### Matriz de hallazgos

| ID | Severidad | Componente | Hallazgo | Estado |
| --- | --- | --- | --- | --- |
| **AUD-01** | 🟠 **ALTO** | `apps/api/src/auth.ts` | `setSessionCookie()` ignoraba `COOKIE_SECURE=false` en `NODE_ENV=production`, rompiendo el login web sobre HTTP LAN/Tailscale en Docker | ✅ **Corregido** |
| **AUD-02** | 🟠 **ALTO** | `apps/api/src/routes/auth.ts` | `POST /api/auth/totp/setup` desactivaba 2FA (`totp_enabled=0`) sin exigir código TOTP, evadiendo `/totp/disable`; faltaba rate-limit en `/totp/*` y revocación de sesiones al cambiar contraseña | ✅ **Corregido** |
| **AUD-03** | 🟠 **ALTO** | `apps/api/src/auth.ts` | `getClientIp()` confiaba en la primera IP de `X-Forwarded-For`, permitiendo evadir `LoginRateLimiter` cambiando la cabecera | ✅ **Corregido** |
| **AUD-04** | 🟠 **ALTO** | `apps/api/src/routes/control.ts` | Tokens con scope `wol` (guardados en un Atajo de pantalla de bloqueo) podían parar/reiniciar contenedores Docker, controlar Tintero y leer `/audit` | ✅ **Corregido** |
| **AUD-05** | 🟠 **ALTO** | `apps/api/src/db.ts` | `CREATE TABLE IF NOT EXISTS api_tokens` no actualizaba el `CHECK (scope IN ...)` en bases SQLite existentes para permitir `'expense'` | ✅ **Corregido** |
| **AUD-06** | 🟠 **ALTO** | `apps/mobile/src/screens/ControlScreen.tsx`, `apps/web/src/components/ControlView.tsx` | Desajuste de contrato `tintero.running` / `models[]` vs `online` / `model` mostraba Tintero siempre apagado en iPhone y modelo vacío en web | ✅ **Corregido (móvil y web)** |
| **AUD-07** | 🟠 **ALTO** | `apps/mobile/src/lib/cache.ts`, `api.ts` | `api.logout()` no limpiaba `kairos_cache_v1:*` en `AsyncStorage` (fuga de caché entre usuarios) y `fetch()` carecía de timeout para fallback offline | ✅ **Corregido** |
| **AUD-08** | 🟡 **MEDIO** | `infra/Caddyfile.example` + Cloudflare Tunnel | Si `cloudflared` local apunta a Caddy en `127.0.0.1`, `remote_ip` es `127.0.0.1` y evade `@public_blocked` salvo regla WAF o chequeo de `CF-Connecting-IP` | ⏳ **Mitigación documental / pendiente** |
| **AUD-09** | 🟡 **MEDIO** | `apps/api/src/totp.ts` | Sin registro de `totp_last_step`: un código TOTP puede reutilizarse dentro de la ventana de 90 s (`window=1`) | ⏳ **Planificado (P0)** |
| **AUD-10** | 🟡 **MEDIO** | `docker-compose.yml` | `network_mode: host` expone `:3080` en `0.0.0.0`; requiere firewall host o `HOST=127.0.0.1` cuando Caddy corre local | ⏳ **Verificar en host** |
| **AUD-11** | 🟡 **MEDIO** | `apps/api/src/app.ts` | Sin cabecera `Content-Security-Policy` explícita ni limpieza periódica automática de sesiones expiradas | ⏳ **Planificado (P1)** |
| **AUD-12** | 🟡 **MEDIO** | `apps/mobile/App.tsx` | Arranque en frío sin red expulsa a `LoginScreen` al fallar `api.getMe()` por timeout (en vez de distinguir `401` vs error de red) | ⏳ **Planificado (P1)** |
| **AUD-13** | 🔵 **BAJO** | `apps/api/src/routes/expenses.ts`, `ai.ts`, `notifications.ts` | Desfase horario UTC vs `Europe/Madrid` entre 00:00–01:59 al omitir `expense_date` y al parsear `due_at` sin hora en notificaciones iOS | ⏳ **Planificado (P2)** |
| **AUD-14** | 🔵 **BAJO** | `apps/api/src/routes/control.ts`, `apps/web/src/components/ControlView.tsx` | `buffer` sin tope en `sendAyudanteRequest`; validación de esquema `https?://` en `servicios.json` (`svc.url`) | ✅ **Corregido en web** / P2 en API |

---

## 2. Auditoría de Seguridad

### 2.1 Autenticación, `scrypt`, TOTP y Rate Limiting
- **Hashing de contraseñas (`✅ VERIFICADO`):** `scryptSync(password, salt, 64)` con sal aleatoria de 16 bytes por usuario y comparación en tiempo constante (`timingSafeEqual`). *Nota menor:* si el usuario no existe, `verifyPassword()` se cortocircuita en `login` (~40 ms vs < 1 ms), creando un oráculo de enumeración menor en un sistema de 2 usuarios; puede eliminarse con un hash dummy constante.
- **TOTP 2FA (`✅ CORREGIDO` + `🟡 RESIDUAL`):**
  - Implementación RFC 6238 limpia (`HMAC-SHA1`, 6 dígitos, 30 s, comparación `timingSafeEqual`).
  - **AUD-02 resuelto:** `POST /api/auth/totp/setup` ahora rechaza con `409 Conflict` si `totp_enabled = 1`; `/totp/verify` y `/totp/disable` pasan por `LoginRateLimiter`; `POST /api/auth/password` revoca todas las demás sesiones activas (`DELETE FROM sessions WHERE user_id = ? AND token_hash != ?`).
  - **AUD-09 residual:** añadir columna `totp_last_step` en `users` para bloquear replay dentro de la ventana de 90 s (`[-1, 0, +1]`).
- **Protección contra fuerza bruta (`✅ CORREGIDO`):**
  - **AUD-03 resuelto:** `getClientIp()` prioriza `CF-Connecting-IP` → `X-Real-IP` → último elemento de `X-Forwarded-For`, reduciendo el spoofing de IP. Además, `LoginRateLimiter` aplica backoff exponencial por par `(ip, username)` desde el 3.er fallo **y** un límite global por `username` desde el 6.º fallo, con poda automática acotada a `maxEntries = 5000` para evitar fugas de memoria bajo DDoS.

### 2.2 Aislamiento multiusuario (IDOR) y Scopes de tokens
- **Aislamiento por `user_id` (`✅ VERIFICADO`):** revisadas todas las rutas:
  - `/api/subscriptions` (`GET`, `/calendar`, `/summary`, `POST`, `PATCH /:id`, `DELETE /:id`, `/import/confirm`): todas filtran por `auth.user.id`.
  - `/api/expenses` (`GET`, `POST`, `POST /quick`, `DELETE /:id`): estrictamente filtradas por `auth.user.id`.
  - `/api/reminders` (`GET`, `POST`, `PATCH /:id`, `DELETE /:id`): además valida que `subscription_id` referenciada pertenezca al mismo `user_id`.
  - `/api/note`, `/api/feed/text`, `/api/preferences`, `/api/tokens`, `/api/ai/*`: strictly scoped a `auth.user.id`.
  - `/api/users/*` y `/api/control/*`: exigen `requireAdmin()`. En `/api/ai/ask`, el resumen del homelab solo se inyecta si `auth.user.role === 'admin'`.
- **Scopes de API Tokens (`✅ CORREGIDO`):**
  - **AUD-04 resuelto:** un token `wol` (destinado a pantalla de bloqueo/Siri) ya **no** puede llamar a `POST /api/control/containers/:name/:action`, `POST /api/control/tintero/:action` ni `GET /api/control/audit`.
  - **AUD-05 resuelto:** `migrateApiTokensExpenseScope()` actualiza bases SQLite previas de forma transaccional para aceptar `'expense'`.
  - Matriz efectiva de scopes verificada:
    - `feed`: `GET /api/feed/text`, `GET /api/note`, `GET /api/auth/me`, `POST /api/auth/logout`.
    - `expense`: **exclusivamente** `POST /api/expenses/quick`.
    - `wol` *(solo `admin`)*: `POST /api/control/wol`, `GET /api/control/status`, `GET /api/control/tintero/status`.
    - `mcp`: suscripciones, gastos, recordatorios, nota, preferencias, IA y control (`admin`).
    - `full` / sesión: acceso completo de usuario (y `admin` si el rol lo permite).

### 2.3 Inyección SQL, Unix Socket y Validación de Contenedores
- **SQLite (`✅ VERIFICADO`):** 100 % consultas parametrizadas (`?`) vía `node:sqlite`. Parámetros `month` validados con `/^\d{4}-(0[1-9]|1[0-2])$/` tanto en `/api/subscriptions` como en `/api/expenses`.
- **Control de contenedores (`✅ VERIFICADO`):** `CONTAINER_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/` y mapa cerrado de acciones (`restart|stop|start`) impiden inyección de argumentos o caracteres de control en JSONL sobre `/run/homelab-panel-ayudante/ayudante.sock`. Todas las acciones quedan auditadas en `control_audit`.
- **`tintero-agent.mjs` (`✅ VERIFICADO`):** usa `execFile('systemctl', ['--user', ...args, SERVICE_NAME])` sin shell intermedia (inmune a command injection), verifica Bearer token con `timingSafeEqual` y aplica timeout de 12 s.

### 2.4 Riesgos SSRF y Recursos Externos
- **Backend (`✅ VERIFICADO`):** ninguna URL de salida (`AI_BASE_URL`, `AI_FALLBACK_BASE_URL`, `TINTERO_URL`, `TINTERO_AGENT_URL`) procede de peticiones HTTP del usuario; solo se leen de variables de entorno del host. No existe vector SSRF explotable por usuarios.
- **Frontend (`🔵 BAJO`):** `BrandIcon` y `ServiceIcon` cargan iconos desde `cdn.jsdelivr.net`, `cdn.simpleicons.org` y Google Favicons desde el navegador/app (no desde el servidor). En web se envía `referrerPolicy="no-referrer"`.
- **Enlaces externos en `ControlView.tsx` (`✅ CORREGIDO`):** validados con `/^https?:\/\//i` sobre `svc.url` antes de renderizar `<a href>`, evitando esquemas `javascript:` ante un `servicios.json` corrupto.

### 2.5 Cookies, Cabeceras HTTP, CORS, Docker y Perímetro
- **Cookies (`✅ CORREGIDO`):** **AUD-01 resuelto** — `setSessionCookie()` y `clearSessionCookie()` respetan `COOKIE_SECURE` (`true` detrás de HTTPS/Caddy/Cloudflare, `false` si se usa HTTP directo en LAN/Tailscale), manteniendo siempre `HttpOnly: true` y `SameSite: 'Lax'`.
- **Cabeceras de seguridad (`✅ VERIFICADO`):** `apps/api/src/app.ts` inyecta `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` y `Permissions-Policy: camera=(), microphone=(), geolocation=()`. Falta añadir `Content-Security-Policy` (**AUD-11**).
- **CORS (`✅ VERIFICADO`):** sin cabeceras permisivas `*`; el cliente web se sirve desde el mismo origen (`:3080`) y la app iOS nativa no depende de CORS.
- **Docker (`✅ VERIFICADO` + `🟡 NOTA`):** imagen multi-stage `node:24-slim`, ejecución no-root `kairos` (`uid 1001`), `no-new-privileges:true`, montajes `:ro` para `snapshot.json` y `servicios.json`.
  - **AUD-10:** al requerir `network_mode: host` (para WoL UDP broadcast y Ollama local), el puerto `3080` queda enlazado a `0.0.0.0`. Asegura con `ufw`/`nftables` que el puerto `3080` solo acepte tráfico de LAN (`192.168.0.0/16`) y Tailscale (`100.64.0.0/10`), o configura `HOST=127.0.0.1` si todo entra por Caddy local.
  - Si deseas controlar contenedores Docker desde dentro del contenedor Avalon, monta el directorio del socket (`/run/homelab-panel-ayudante:/run/homelab-panel-ayudante`) con permisos de grupo apropiados para `uid 1001`.
- **Caveat crítico de Caddy + Cloudflare Tunnel (`🟡 AUD-08`):**
  - En `infra/Caddyfile.example`, `@public_blocked` excluye `127.0.0.1` y `::1` de los bloqueos a `/api/control/*` y `/api/mcp/*`.
  - Si `cloudflared` se ejecuta **en el mismo servidor** y apunta a `https://127.0.0.1:443` (Caddy), la IP remota TCP que ve Caddy será `127.0.0.1`, eludiendo `@public_blocked`.
  - **Solución obligatoria:** (1) mantener siempre la regla WAF de Cloudflare bloqueando `/api/control/*`, `/api/mcp/*` y `/api/users/*`, **y** (2) añadir en Caddy una regla extra que bloquee `/api/control/*` y `/api/mcp/*` siempre que exista la cabecera `CF-Connecting-IP` o `CF-Ray`:
    ```caddyfile
    @cf_blocked {
        header CF-Connecting-IP *
        path /api/control/* /api/mcp/* /api/users/*
    }
    respond @cf_blocked "Forbidden via public tunnel" 403
    ```

---

## 3. Fiabilidad y Márgenes de Fallo

| Dependencia / Escenario | Comportamiento actual | Veredicto |
| --- | --- | --- |
| **SQLite concurrencia y durabilidad** | `PRAGMA journal_mode = WAL`, `busy_timeout = 5000`, `synchronous = NORMAL`, `foreign_keys = ON`. | ✅ Sólido · Falta backup online `.backup` (ver `ARQUITECTURA.md §7.1`) |
| **Ollama local (`qwen3:4b`) / IA cloud sin API key** | Si `AI_BASE_URL` externa no tiene `AI_API_KEY`, se salta directamente a Ollama local sin esperar fallo; timeout 45 s; `think: false` + strip `<think>`; fallo devuelve `502` sin consumir cuota. | ✅ Excelente degradación |
| **Tintero apagado o PC principal offline** | `checkTinteroStatus()` usa timeout de `800 ms` (no penaliza `/api/control/status`); `POST /tintero/start` con agente inaccesible dispara WoL automático si `WOL_TARGET_MAC` está configurada. | ✅ Muy resiliente |
| **`homelab-panel-ayudante` ausente/caído** | Timeout de 30 s en Unix socket; `ENOENT`/`EACCES` devuelven `503` descriptivo y registran auditoría. | ✅ Controlado |
| **`snapshot.json` o `servicios.json` ausente/corrupto** | Lectura envuelta en `try/catch`; devuelve `available: false` y `services: []` sin caer el panel. | ✅ Seguro |
| **Servidor MCP (`apps/mcp`) con API caída** | Timeout de 15 s (`AbortSignal.timeout`), mensajes claros para `401`/`403`/red y respuesta `isError: true` sin tumbar el proceso stdio. | ✅ Resiliente |
| **Fechas 29–31 y DST** | `packages/shared/src/finance.ts` usa `Date.UTC` y `clampDay()` (día 31 en febrero → 28/29 sin saltos de mes ni desvíos DST). | ✅ Correcto · Nota UTC vs `Europe/Madrid` (AUD-13) |
| **Caché offline móvil (`apps/mobile`)** | Carga inmediata desde `AsyncStorage` con badge `"Offline · caché local"`, timeout 10 s / 35 s (`AbortController`) y limpieza completa en `logout()`. | ✅ Bueno · Mejorar arranque offline en `App.tsx` (AUD-12) |
| **Rendimiento Expo Reanimated (120 Hz)** | Anillos de apertura, barras, gota del dock y paginador horizontal corren en UI thread (`useSharedValue`, `useAnimatedScrollHandler`). | ✅ Fluido a 120 Hz |

---

## 4. Optimizaciones y Eficiencia

1. **Tamaño de bundle web (`apps/web/dist`):**
   - Bundle JS de producción ~86 KB gzip (~273 KB sin comprimir) y CSS ~8 KB gzip con `gzip`/`zstd` en Caddy.
   - *Mejora rápida:* cargar `ControlView` con `React.lazy` para ahorrar ~35 KB a usuarios con rol `user` que nunca abren la pestaña Homelab.
2. **Índices SQLite (`apps/api/src/db.ts`):**
   - Verificados 9 índices tras el endurecimiento: `idx_sessions_user_id`, `idx_subscriptions_user_id`, `idx_subscriptions_user_next_charge`, `idx_reminders_user_id`, `idx_reminders_user_done`, `idx_api_tokens_user_id`, `idx_ai_usage_user_date`, `idx_control_audit_created_at`, `idx_expenses_user_date`.
   - Todas las consultas críticas de calendario, gastos mensuales, feed y cuota IA resuelven por índice sin escaneos completos.
3. **Eficiencia `ETag` / `304 Not Modified`:**
   - Implementado con SHA-256 truncado débil (`W/"..."`) en `/api/feed/text` (JSON y `text/plain`), `/api/reminders`, `/api/subscriptions` y `/api/expenses`.
   - *Oportunidad:* añadir `jsonWithEtag` a `GET /api/note`, `GET /api/subscriptions/calendar` y `GET /api/subscriptions/summary`, y aprovechar `If-None-Match` en el cliente móvil y en los scripts de Mado/Quickshell.
4. **Compacidad de payloads:**
   - El contexto enviado a Ollama/Gemini se trunca de forma determinista por debajo de **2.450 bytes**, manteniendo la latencia local de `qwen3:4b` en ~1–3 s.

---

## 5. Próximos pasos de endurecimiento recomendados

1. **[P0] Backup automatizado de SQLite con `.backup` + `PRAGMA integrity_check`** diario hacia `/srv/datos/copias/kairos/` (systemd timer).
2. **[P0] Añadir regla `@cf_blocked` en Caddy** (`header CF-Connecting-IP *` → `403` en `/api/control/*`, `/api/mcp/*`, `/api/users/*`) para cerrar el bypass de `127.0.0.1` con `cloudflared` local.
3. **[P0] Anti-replay TOTP (`totp_last_step`)** + códigos de recuperación hasheados.
4. **[P1] Arranque offline tolerante en `apps/mobile/App.tsx`**: cachear `UserPublic` en `AsyncStorage` y solo expulsar a login cuando `api.getMe()` devuelva `401`, no en timeout/sin red.
5. **[P1] Política `Content-Security-Policy` estricta** en Caddy/`app.ts` y purga periódica diaria de `sessions` expiradas.
6. **[P2] Normalización de zona horaria (`TZ=Europe/Madrid`)** para `todayYmd()` en gastos rápidos sin fecha y hora fija `09:00` local para recordatorios solo-fecha en `apps/mobile/src/lib/notifications.ts`.
