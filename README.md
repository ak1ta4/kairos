# Kairos

Hub personal self-hosted en el homelab (web, iPhone nativo sin Mac, MCP para Orca e integraciones de escritorio) que unifica en un único monorepo TypeScript:

1. **Control de PC y Homelab (solo `admin`, vía Tailscale / LAN):** telemetría en vivo desde `/var/lib/homelab-estado/snapshot.json` (anillos CPU/RAM/Temp, discos, GPU, seguridad Wazuh/Suricata/ClamAV/Fail2ban), accesos rápidos con iconos PNG reordenables y sincronizados (`/api/preferences`), **Wake-on-LAN (WoL)** UDP en LAN, acciones de contenedores Docker vía `homelab-panel-ayudante` y control de **Motor Tintero** sin SSH (`infra/tintero-agent`).
2. **Módulo `Dispositivos` (solo `admin`, inspirado en `TimBlazic/PluggedIn` + Termius):** vista limpia de `Homelab` y `PC Principal` con titular dinámico (`"X encendidos · Y dormidos"`), acciones rápidas (`Terminal`, `Pantalla / Moonlight`, `IA / GPU`, `Energía / Wake`), métricas `hairline`, snippets guardados y **terminal remota con Step-up TOTP 2FA anti-replay (`totp_last_step`) y sesiones efímeras de 15 min**.
3. **Suscripciones y gastos rápidos en EUR:** calendario de escritorio con espiral metálica, +35 iconos de marca curados, presets en 1 toque, importación CSV/correo y registro instantáneo de **gastos rápidos** (`"Mercadona 23,40"`, chips rápidos, **Apple Pay** y **Doble toque trasero** vía `POST /api/expenses/quick`).
4. **Recordatorios, nota fijada y feed de texto único (solo `admin`):** nota editable fijada (`GET/PUT /api/note`) + recordatorios con prioridad + próximos cobros consolidados en `/api/feed/text` con **`ETag` / `304 Not Modified`** para **Mado** (Windows 11), **Quickshell** (Arch Linux), **Wallpaper Engine** y móvil.
5. **Asistente IA cloud (OpenAI-compatible):** `/api/ai/ask` y `GET /api/ai/status` preparado para **Vercel AI Gateway ($5/mes con DeepSeek)**, Gemini AI Studio o OpenCode Go (sin IA local en la GPU del homelab), tope diario por usuario y contexto compacto (< 2,5 KB).
6. **Servidor MCP fino para Orca (`apps/mcp`):** **9 herramientas** (`list_subscriptions`, `get_monthly_summary_eur`, `get_upcoming_charges`, `add_or_update_subscription`, `list_reminders`, `create_reminder`, `wake_pc`, `add_quick_expense`, `get_or_set_quick_note`) ligadas estrictamente al `user_id` del dueño vía `KAIROS_MCP_TOKEN`.
7. **App iOS nativa sin Mac (`apps/mobile`):** Expo / React Native + Reanimated 120 Hz con identidad **Gray Atmospheric Gradient + Gruvbox Orange (`#FE8019`)**, caché en memoria, notificaciones locales y compilación `.ipa` en la nube para **SideStore** (0 €), en paridad total con la web app (`apps/web`).

## Stack del monorepo

| Paquete / App | Tecnología | Rol |
| --- | --- | --- |
| `packages/shared` (`@kairos/shared`) | TypeScript + Zod | Tipos, esquemas de validación, cálculos EUR y generador de feed |
| `apps/api` (`@kairos/api`) | Node 24 + Hono + `better-sqlite3-multiple-ciphers` | API REST, auth (`scrypt` + TOTP), SQLite cifrado en formato SQLCipher v4 con WAL en `/srv/datos/kairos`, gastos rápidos, WoL, ayudante Docker, Tintero, IA y estáticos web |
| `apps/web` (`@kairos/web`) | React + Vite + Tailwind + TypeScript | Web app con tema Gray + Gruvbox Orange, Homelab, calendario en espiral, gastos rápidos, avisos, IA y ajustes |
| `apps/mobile` | Expo (React Native + Reanimated) | Cliente iOS nativo sin Mac (SideStore), paginador 120 Hz, caché en memoria y notificaciones locales |
| `apps/mcp` (`@kairos/mcp`) | `@modelcontextprotocol/sdk` (stdio) | Servidor MCP de 9 herramientas para conectar Kairos a un bot de Orca |
| `infra/tintero-agent` | Node 24 (0 deps) + systemd user | Agente HTTP con Bearer token para controlar `tintero.service` sin SSH |

## Seguridad y despliegue 24/7 en homelab

- **Contenedor único endurecido (`Dockerfile` + `docker-compose.yml`):** Node 24 slim multi-stage, usuario no-root `kairos` (`uid 1001`), `no-new-privileges:true`, `network_mode: host` (WoL UDP en LAN + Ollama local) y healthcheck en `/api/health`.
- **Persistencia:** SQLite cifrado en formato SQLCipher v4 con WAL en `/srv/datos/kairos` (montado en `/data`), más montajes `:ro` para `snapshot.json` y `servicios.json`.
- **Capas de seguridad y red dividida:**
  - **Red dividida:** `admin` 100 % vía **Tailscale / LAN** (Homelab, Dispositivos, Terminal estilo Termius con Step-up TOTP 2FA, Avisos, MCP); usuario secundario en subdominio público de **Caddy / Cloudflare** con allowlist estricto solo para **`Pagos` + `IA`** y **bloqueo a 1 único dispositivo aprobado** (revocable por el `admin` en Ajustes).
  - Contraseñas con `scrypt` + **TOTP (2FA) con anti-replay (`totp_last_step`)** + aislamiento estricto por `user_id` + tokens con scopes de mínimo privilegio (`feed`, `expense`, `wol`, `mcp`, `full`).
  - **Caddy (`infra/Caddyfile.example`):** cabeceras HTTPS estrictas y regla `@public_blocked` devolviendo `403` a tráfico público hacia `/api/control/*`, `/api/devices/*`, `/api/reminders/*`, `/api/note`, `/api/feed/*`, `/api/mcp/*` y `/api/users/*` (solo LAN y Tailscale).
  - **Cloudflare Tunnel (`infra/cloudflare-tunnel.md`):** acceso externo (web de Pagos + IA y Apple Pay) con **0 puertos abiertos** en el router + WAF.

## Inicio rápido

La instalación del homelab usa **systemd**. Consulta [cifrado, copias y reversión](docs/SEGURIDAD_Y_ROLLBACK.md) antes de migrar una base existente. Una base en disco requiere clave. El servidor rechaza SQLite en claro.

Desarrollo con una base nueva y credenciales exclusivas para pruebas, desde una copia separada del despliegue.

```bash
umask 077
npm ci
npm run build
mkdir -p data
test -e data/dev.key || openssl rand -hex 32 > data/dev.key
export KAIROS_DB_KEY_FILE="$PWD/data/dev.key"
export DATA_DIR="$PWD/data" NODE_ENV=development HOST=127.0.0.1
export ADMIN_USERNAME=admin
read -rs -p "Contraseña inicial de desarrollo " ADMIN_PASSWORD
export ADMIN_PASSWORD
npm run dev:api
```

En otra terminal, ejecutar `npm run dev:web`. Retirar `ADMIN_PASSWORD` después del primer arranque. Para Docker, preparar un archivo de entorno privado basándose en `.env.example` y proporcionar la clave mediante un archivo montado de solo lectura. El contenedor requiere acceso de su UID al volumen de datos. No arrancar Docker sobre la base en uso por systemd.

## Documentación e infraestructura

- [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md): arquitectura completa, modelo de datos, identidad visual, API, seguridad y mejoras recomendadas al plan.
- [`docs/AUDITORIA.md`](docs/AUDITORIA.md): auditoría completa de seguridad, calidad de código, rendimiento y fiabilidad (hallazgos, mitigaciones verificadas y próximos pasos).
- [`infra/ios-shortcut-apple-pay.md`](infra/ios-shortcut-apple-pay.md): guía en 5 pasos para registrar gastos con **Apple Pay (`Transacción de Wallet`)** y **Doble toque trasero (`Back Tap`)** usando un token `expense`.
- [`infra/ios-shortcut-wol.md`](infra/ios-shortcut-wol.md): guía del Atajo de iOS para Wake-on-LAN desde pantalla de bloqueo y Siri.
- [`infra/Caddyfile.example`](infra/Caddyfile.example): reverse proxy HTTPS con bloqueo LAN/Tailscale para `/api/control/*` y `/api/mcp/*`.
- [`infra/cloudflare-tunnel.md`](infra/cloudflare-tunnel.md): guía de Cloudflare Tunnel sin abrir puertos.
- [`infra/orca-mcp-setup.md`](infra/orca-mcp-setup.md): configuración de `@kairos/mcp` en un bot de Orca (`orca bot tools add`).
- [`infra/tintero-agent/README.md`](infra/tintero-agent/README.md): instalación del agente remoto sin SSH para Motor Tintero.
