# Avalon

Hub personal self-hosted en el homelab (web, iPhone nativo sin Mac, widgets interactivos de iOS, MCP para Orca e integraciones de escritorio), anteriormente conocido como **Kairos**, en el repositorio [`ak1ta4/Avalon`](https://github.com/ak1ta4/Avalon).

> Los identificadores internos se mantienen por compatibilidad con sesiones, datos, `systemd`, `Mado` y actualizaciones mediante iLoader/SideStore: `com.akit4.kairos`, `group.com.akit4.kairos`, `kairos://avisos`, `@kairos/shared`, `kairos.service` y `/srv/datos/kairos`.

## Módulos principales

1. **Control de PC y Homelab (solo `admin`, vía Tailscale / LAN):** saludo **`BIENVENIDO A Avalon`** (`Bienvenido a Avalon` en web), telemetría en vivo desde `/var/lib/homelab-estado/snapshot.json` (anillos CPU/RAM/Temp, **`Rendimiento & Temperaturas`** con telemetría segmentada y estados térmicos, **`Copias & Discos`** con estado por volumen y acceso diferenciado a copias/snapshots, GPU y seguridad Wazuh/Suricata/ClamAV/Fail2ban), accesos rápidos con iconos PNG reordenables por arrastre y sincronizados (`/api/preferences`), **Wake-on-LAN (WoL)** UDP en LAN, acciones de contenedores Docker vía `homelab-panel-ayudante` y control de **Motor Tintero** sin SSH (`infra/tintero-agent`).
2. **Módulo `Dispositivos` (solo `admin`, inspirado en `TimBlazic/PluggedIn` + Termius):** vista limpia de `Homelab` y `PC Principal` con métricas `hairline`, snippets guardados y **terminal remota con Step-up TOTP 2FA anti-replay (`totp_last_step`) y sesiones efímeras de 15 min**.
3. **Pagos / Suscripciones y gastos rápidos en EUR:** calendario con espiral metálica, +35 iconos de marca curados, presets en 1 toque, importación CSV/correo, animaciones escalonadas suaves en móvil y registro instantáneo de **gastos rápidos** (`POST /api/expenses/quick`, Apple Pay y Doble toque trasero).
4. **Avisos / Recordatorios y feed único (solo `admin`):**
   - Sin apartado editable de «Nota rápida» en los clientes (el endpoint `/api/note` se conserva en backend para Mado/Arch).
   - Fecha siempre vacía por defecto, con un único botón `Fecha` (sin «Hoy», «Mañana» ni texto «Sin fecha») y `×` discreto para quitarla.
   - Sin botón `Reordenar`, lápiz ni papelera en la fila cerrada: en móvil **mantienes pulsada** la fila para arrastrarla arriba/abajo (`PUT /api/reminders/reorder`) y **tocas el texto** para editar o eliminar dentro del panel (en web: clic en el texto + drag-and-drop con Pointer Events y flechas de teclado).
   - Próximos cobros (7 días) y feed `/api/feed/text` con **`ETag` / `304 Not Modified`** para **Mado** (Windows 11) y **Quickshell** (Arch Linux).
5. **Asistente IA cloud (OpenAI-compatible):** `/api/ai/ask` y `GET /api/ai/status` con tope diario por usuario y contexto compacto (< 2,5 KB).
6. **Servidor MCP fino para Orca (`apps/mcp`):** **9 herramientas** ligadas al `user_id` del dueño vía `KAIROS_MCP_TOKEN`.
7. **App iOS nativa sin Mac (`apps/mobile`, versión `1.0.10` en `feat/cifrado-db-sqlcipher`):** Expo SDK 58 / React Native + Reanimated, identidad **Torre de Avalon**, **4 temas persistidos** en claro y oscuro (`Clásico` por defecto, `Avalon`, `Niebla` y `Brasa`) con fondos atmosféricos radiales y `topFade` dinámico, widgets de pantalla de inicio y bloqueo (`KairosWidgets.appex` / `Avalon Widgets`) con círculos pequeños (`14 pt`), actualización optimista inmediata con `beginBackgroundTask` + rollback y deep link `kairos://avisos`. Compilación `.ipa` en GitHub Actions para **SideStore / iLoader** (0 €).

## Estado actual de ramas

- **`feat/cifrado-db-sqlcipher`:** rama activa de desarrollo y compilación (SQLCipher v4, endurecimiento de seguridad, WidgetKit y **Avalon `1.0.10`**).
- **`main`:** se mantiene en la referencia previa hasta decidir la fusión.

## Stack del monorepo

| Paquete / App | Tecnología | Rol |
| --- | --- | --- |
| `packages/shared` (`@kairos/shared`) | TypeScript + Zod | Tipos, esquemas de validación, cálculos EUR y generador de feed |
| `apps/api` (`@kairos/api`) | Node 24 + Hono + `better-sqlite3-multiple-ciphers` | API REST, auth (`scrypt` + TOTP), SQLite cifrado en formato SQLCipher v4 con WAL en `/srv/datos/kairos`, gastos rápidos, WoL, ayudante Docker, Tintero, IA y estáticos web |
| `apps/web` (`@kairos/web`) | React + Vite + Tailwind + TypeScript | Web app servida desde `apps/web/dist` (`WEB_DIST_DIR`), con marca Avalon, cabecera Homelab limpia y Avisos actualizados |
| `apps/mobile` | Expo (React Native + Reanimated) + WidgetKit Swift | Cliente iOS nativo (`Avalon`), 4 temas persistentes, drag-and-drop directo, caché en memoria y widgets interactivos |
| `apps/mcp` (`@kairos/mcp`) | `@modelcontextprotocol/sdk` (stdio) | Servidor MCP de 9 herramientas para conectar Avalon a un bot de Orca |
| `infra/tintero-agent` | Node 24 (0 deps) + systemd user | Agente HTTP con Bearer token para controlar `tintero.service` sin SSH |

## Seguridad y despliegue 24/7 en homelab

- **Despliegue nativo (`systemd`):** `kairos.service` ejecuta Node 24 con credenciales cifradas de `systemd` (`kairos-db-key`, `kairos-env`, `kairos-ssh`), base SQLCipher v4 en `/srv/datos/kairos`, HTTPS vía Tailscale Serve y `WEB_DIST_DIR` apuntando a `apps/web/dist`.
- **Contenedor alternativo endurecido (`Dockerfile` + `docker-compose.yml`):** usuario no-root (`uid 1001`), `no-new-privileges:true`, `network_mode: host` y healthcheck en `/api/health`. No arrancar Docker sobre la base en uso por `systemd`.
- **Capas de seguridad:**
  - **Red dividida:** `admin` vía **Tailscale / LAN**; usuario secundario preparado para subdominio público con allowlist (`Pagos` + `IA`) y bloqueo a 1 dispositivo.
  - Contraseñas con `scrypt` + **TOTP (2FA) con anti-replay (`totp_last_step`)** + aislamiento por `user_id` + tokens con scopes de mínimo privilegio (`feed`, `expense`, `wol`, `mcp`, `full`).
  - **WidgetKit sin credenciales en UserDefaults/App Group:** snapshot privado bajo protección completa y resumen mínimo con HMAC local por `(id, revision)` y autenticación local de iOS (`CompleteReminderIntent`).

## Inicio rápido

La instalación del homelab usa **systemd**. Consulta [cifrado, copias y reversión](docs/SEGURIDAD_Y_ROLLBACK.md) antes de migrar una base existente. Una base en disco requiere clave; el servidor rechaza SQLite en claro.

Desarrollo con una base nueva y credenciales exclusivas para pruebas, desde una copia separada del despliegue:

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

En otra terminal, ejecuta `npm run dev:web`. Retira `ADMIN_PASSWORD` después del primer arranque.

## Documentación e infraestructura

- [`docs/avalon.md`](docs/avalon.md): identidad visual de Avalon, 4 temas móviles, emblema Torre de Avalon, reglas de compatibilidad interna y cambios UX de Avisos.
- [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md): arquitectura completa, modelo de datos, API y seguridad.
- [`docs/AUDITORIA.md`](docs/AUDITORIA.md): auditoría de seguridad, calidad de código, rendimiento y fiabilidad.
- [`docs/SEGURIDAD_Y_ROLLBACK.md`](docs/SEGURIDAD_Y_ROLLBACK.md): cifrado SQLCipher, copias y ensayo de recuperación.
- [`apps/mobile/README.md`](apps/mobile/README.md): compilación sin Mac en GitHub Actions, instalación con iLoader/SideStore y widgets.
- [`infra/ios-shortcut-apple-pay.md`](infra/ios-shortcut-apple-pay.md): gastos rápidos con Apple Pay y Doble toque trasero.
- [`infra/ios-shortcut-wol.md`](infra/ios-shortcut-wol.md): Atajo iOS para Wake-on-LAN.
- [`infra/Caddyfile.example`](infra/Caddyfile.example): reverse proxy HTTPS con bloqueo LAN/Tailscale.
- [`infra/cloudflare-tunnel.md`](infra/cloudflare-tunnel.md): guía de Cloudflare Tunnel sin abrir puertos.
- [`infra/orca-mcp-setup.md`](infra/orca-mcp-setup.md): configuración de `@kairos/mcp` en un bot de Orca.
- [`infra/tintero-agent/README.md`](infra/tintero-agent/README.md): agente remoto sin SSH para Motor Tintero.
