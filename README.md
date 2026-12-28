# Kairos *(nombre provisional)*

Hub web, móvil e integraciones self-hosted en el homelab que unifica en un único monorepo TypeScript:

1. **Recordatorios y feed de texto único:** recordatorios con prioridad y endpoint `/api/feed/text` consumible desde el notch de **Mado**, **Arch Linux**, **Wallpaper Engine** y móvil.
2. **Suscripciones y pagos mensuales en EUR:** calendario visual en espiral con logos por fecha, total mensual/anual en EUR, próximos cobros, recordatorios automáticos y alta inicial asistida desde CSV/correo (con revisión manual).
3. **Consultas IA integradas (0 € en API):** `/api/ai/ask` con cliente OpenAI-compatible y fallback automático en `429`/error (Gemini AI Studio free tier / OpenCode Go → Ollama local 3B–4B con `keep_alive=1m`), con tope diario por usuario.
4. **Módulo de Control PC / Homelab (solo `admin`):** Wake-on-LAN (WoL) UDP desde el homelab hacia la LAN, estado del PC principal y lectura del snapshot del homelab (`/var/lib/homelab-estado/snapshot.json`).
5. **Servidor MCP fino para Orca (`apps/mcp`):** 7 herramientas ligadas exclusivamente al `user_id` del dueño vía `KAIROS_MCP_TOKEN`.
6. **App móvil iOS nativa sin Mac (`apps/mobile`):** cliente Expo / React Native compilable en la nube (GitHub Actions `macos-latest` / EAS Build) para instalar con **SideStore** a 0 €, más web app responsiva para PC y para la otra persona.

## Stack del monorepo

| Paquete / App | Tecnología | Rol |
| --- | --- | --- |
| `packages/shared` (`@kairos/shared`) | TypeScript + Zod | Tipos, esquemas de validación y helpers compartidos |
| `apps/api` (`@kairos/api`) | Node 24 + Hono + `node:sqlite` | API REST, auth (`scrypt` + TOTP), SQLite en `/srv/datos/kairos`, WoL, IA y servicio de estáticos web |
| `apps/web` (`@kairos/web`) | React + Vite + TypeScript | Web app con calendario en espiral, recordatorios, importador, chat IA y panel `admin` |
| `apps/mobile` | Expo (React Native + TypeScript) | Cliente iOS nativo sin Mac (SideStore) + notificaciones locales |
| `apps/mcp` (`@kairos/mcp`) | `@modelcontextprotocol/sdk` (stdio) | Servidor MCP fino para conectar Kairos a un bot de Orca |

## Seguridad y despliegue en homelab

- **Contenedor único endurecido (`Dockerfile` + `docker-compose.yml`):** Node 24 slim multi-stage, usuario no-root `kairos` (`uid 1001`), `no-new-privileges:true`, `network_mode: host` (para paquetes mágicos UDP de WoL en LAN) y healthcheck en `/api/health`.
- **Persistencia:** base de datos SQLite y estado en `/srv/datos/kairos` (montado en `/data`).
- **Capas de seguridad:**
  - Contraseñas con `scrypt` + **TOTP (2FA)** opcional/recomendado para `admin` + aislamiento estricto por `user_id`.
  - **Caddy (`infra/Caddyfile.example`):** cabeceras HTTPS estrictas y regla `@public_blocked` que devuelve `403` a cualquier tráfico de Internet público hacia `/api/control/*` y `/api/mcp/*` (solo LAN y Tailscale).
  - **Cloudflare Tunnel (`infra/cloudflare-tunnel.md`):** opción de exposición externa con **0 puertos abiertos** en el router + reglas WAF opcionales por país.

## Inicio rápido

```bash
cp .env.example .env
# Editar .env (ADMIN_PASSWORD, AI_*, WOL_TARGET_MAC, etc.)

# Desarrollo local
npm install
npm run build
npm run dev:api
npm run dev:web

# Producción en homelab (Docker)
docker compose up -d --build
```

## Documentación e infraestructura

- [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md): arquitectura completa, modelo de datos, API REST, seguridad y hoja de ruta (incluyendo futuras ideas como dual-boot one-shot Arch → Windows).
- [`infra/Caddyfile.example`](infra/Caddyfile.example): reverse proxy HTTPS con bloqueo LAN/Tailscale para `/api/control/*` y `/api/mcp/*`.
- [`infra/cloudflare-tunnel.md`](infra/cloudflare-tunnel.md): guía de Cloudflare Tunnel sin abrir puertos.
- [`infra/ios-shortcut-wol.md`](infra/ios-shortcut-wol.md): guía del Atajo de iOS para Wake-on-LAN desde pantalla de bloqueo y Siri.
- [`infra/orca-mcp-setup.md`](infra/orca-mcp-setup.md): configuración de `@kairos/mcp` en un bot de Orca (`orca bot tools add`).
