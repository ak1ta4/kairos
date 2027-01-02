<p align="center">
  <img src="assets/avalon-logo.svg" width="144" height="144" alt="Avalon — Logo de la Torre de Avalon" />
</p>

<h1 align="center">Avalon</h1>

<p align="center">
  <strong>Hub personal self-hosted para control del homelab, equipos, suscripciones y avisos sincronizados</strong><br />
  Telemetría en vivo · Terminal remota con TOTP · Vídeo HLS universal · Suscripciones y gastos rápidos · App iOS nativa + Widgets interactivos · MCP
</p>

<p align="center">
  <img src="https://img.shields.io/badge/iOS-Expo%2058%20%7C%20WidgetKit-0D1320?style=flat-square&logo=apple&logoColor=F2F0EA" alt="iOS Expo 58 y WidgetKit" />
  <img src="https://img.shields.io/badge/API-Node%2024%20%7C%20Hono-D9B266?style=flat-square&logo=nodedotjs&logoColor=0E1014" alt="Node 24 y Hono" />
  <img src="https://img.shields.io/badge/DB-SQLCipher%20v4-3A5E96?style=flat-square&logo=sqlite&logoColor=white" alt="SQLCipher v4" />
  <img src="https://img.shields.io/badge/Web-React%20%7C%20Vite-111827?style=flat-square&logo=react&logoColor=D9B266" alt="React y Vite" />
  <img src="https://img.shields.io/badge/Video-Apple%20HLS%20(fMP4)-1A2438?style=flat-square&logo=ffmpeg&logoColor=F2F0EA" alt="HLS mediante ffmpeg" />
  <img src="https://img.shields.io/badge/Version-1.0.12-FE8019?style=flat-square" alt="Avalon iOS 1.0.12" />
</p>

---

**Avalon** (inspirado en la *Tower of Avalon* de *Fate/Grand Order*) reúne el control del homelab, la gestión de equipos, el explorador de archivos con reproducción universal de vídeo, los pagos recurrentes en EUR, los avisos sincronizados y un puente acotado de IA/MCP en un único monorepo TypeScript self-hosted — servido sobre **SQLCipher v4** cifrado y **Tailscale HTTPS**, con un cliente iOS nativo compilado en la nube para **SideStore / iLoader** (sin necesidad de Mac).

## Funcionalidades

- **Control del Homelab (`admin` · Tailscale / LAN)** — Telemetría en vivo del host (`RAM`, `CPU`, `GPU`, sensores térmicos, carga media, discos y copias/instantáneas) con la hoja de detalle **Rendimiento y Temperaturas** rediseñada (tira superior de 3 KPIs, tarjeta de memoria/swap, columnas de carga CPU, barras térmicas y tarjeta dedicada para la VRAM de la GPU), inspección de Wazuh / Suricata / ClamAV / Fail2ban, accesos rápidos reordenables por arrastre (`/api/preferences`), **Wake-on-LAN** por UDP, acciones Docker mediante helper privilegiado por socket Unix y control de **Motor Tintero** sin SSH (`infra/tintero-agent`).
- **Equipos y explorador de archivos (`admin`)** — Vista clara de estado para `Homelab` y `PC Principal`, snippets guardados, **terminal remota protegida con TOTP** (anti-replay `totp_last_step`, sesiones efímeras de 15 minutos) y explorador de archivos confinado (*root-jailed*) con:
  - Pastillas de filtro **`Todo / Fotos / Vídeos`** con contadores en tiempo real y vistas de cuadrícula o lista.
  - **Reproducción universal de vídeo en iOS:** streaming directo Range `206` para MP4/M4V/MOV nativos (`h264` / `hevc hvc1`), y **fMP4 HLS nativo de Apple** (`index.m3u8` + `init.mp4` + `seg_XXXXX.m4s`) mediante `ffmpeg`/`ffprobe` para `.mkv` (incluido audio AC3/DTS/Opus y H.264 10-bit Hi10p), `.avi`, `.webm`, `.wmv`, `.flv`, `.mts`, `.m2ts`, `.mpg`, `.ogv` y `.3gp`.
  - Tickets de streaming CSPRNG de vida corta (sin tokens Bearer en la URL, bloqueados con `403` en la cabecera de entrada pública).
- **Suscripciones y gastos rápidos (EUR)** — Calendario encuadernado en espiral, más de 35 iconos de marca, ajustes rápidos de un toque, importación por CSV/correo, animaciones escalonadas suaves en iOS y registro instantáneo de gastos desde **Apple Pay / Doble toque trasero** (`POST /api/expenses/quick`).
- **Avisos y feed sincronizado (`admin`)** — Sin ruido de nota rápida editable en los clientes (`/api/note` se mantiene en la API para integraciones de escritorio). Botón único y limpio **`Fecha`** situado junto a los chips de prioridad (vacío por defecto, sin etiqueta «Sin fecha»). Mantener pulsado en cualquier punto de la fila permite reordenar por arrastre con un indicador superior de inserción en tiempo real (`ReminderDropIndicator`), tocar el texto permite editar o eliminar, y `/api/feed/text` se sirve con **`ETag` / `304 Not Modified`** para **Mado** (Windows 11) y **Quickshell** (Arch Linux).
- **Asistente IA y MCP (`apps/mcp`)** — Endpoints `/api/ai/ask` y `/api/ai/status` compatibles con OpenAI con límites diarios por usuario, además de un servidor MCP fino por stdio que expone **9 herramientas acotadas** a bots de Orca.
- **App iOS nativa + Widgets interactivos (`apps/mobile`, `1.0.12`)** — Expo SDK 58 / React Native + Reanimated + Swift WidgetKit:
  - Icono y splash nocturno centrado `1:1` con la **Torre de Avalon** (`#050914`).
  - **4 temas persistidos** (oscuro y claro): `Clásico` (grafito + naranja por defecto), `Avalon` (zafiro-obsidiana profundo `#0D1320 → #05080F` + oro champán `#D9B266`), `Niebla` y `Brasa` sobre un `LiquidBackdrop` atmosférico de 3 capas con viñeta sutil.
  - Círculos de aviso en pantalla de bloqueo (`14 pt`) con respuesta inmediata `.invalidatableContent()`, estado de confirmación **`checkmark.circle.fill` + tachado + `Hecho`** mantenido durante `2,2 s`, retirada automática del timeline promoviendo el aviso de respaldo, persistencia de sesión en Keychain con `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` y enlace profundo `kairos://avisos`.

---

## Identidad visual y temas (`1.0.12`)

| Tema | Fondo oscuro | Fondo claro | Acento oscuro | Acento claro |
| --- | --- | --- | --- | --- |
| **Clásico** *(por defecto)* | `#26262B` → `#0E0E11` | `#F5F5F7` → `#EFEFF2` | `#FE8019` | `#D65D0E` |
| **Avalon** | `#0D1320` → `#05080F` | `#F5F2EB` → `#E7E2D6` | `#D9B266` | `#8B6520` |
| **Niebla** | `#172929` → `#0F1A1A` | `#F2F6F5` → `#E5EEEC` | `#64CFC0` | `#0E7A6E` |
| **Brasa** | `#281E24` → `#1A1317` | `#F9F5F2` → `#EFE7E1` | `#EC8A6B` | `#B54C2E` |

Consulta [`docs/avalon.md`](docs/avalon.md) para ver las mediciones de contraste, especificaciones del icono y detalles de interacción.

---

## Estructura del repositorio

```text
Avalon/
├── assets/
│   ├── avalon-logo.svg        # Logo redondeado nocturno de la Torre de Avalon (README)
│   └── avalon-logo.png        # Logo PNG 512×512
├── packages/
│   └── shared/                # Esquemas TypeScript + Zod, cálculos EUR y generador de feed
├── apps/
│   ├── api/                   # Node 24 + Hono + SQLCipher v4 + streaming HLS de archivos
│   ├── web/                   # Panel web React 18 + Vite + Tailwind
│   ├── mobile/                # Cliente iOS Expo SDK 58 + extensión Swift WidgetKit
│   └── mcp/                   # Servidor MCP fino por stdio (9 herramientas) para bots de Orca
├── infra/
│   ├── security/              # Endurecimiento, migración, recuperación y unidades del helper
│   ├── tintero-agent/         # Agente HTTP LAN sin dependencias para Tintero y motores IA
│   ├── Caddyfile.example      # Plantilla de proxy inverso con red dividida
│   ├── cloudflare-tunnel.md   # Configuración de entrada pública para usuario secundario
│   ├── ios-shortcut-*.md      # Guías de Atajos para Apple Pay, Doble toque y Wake-on-LAN
│   └── orca-mcp-setup.md      # Conexión del servidor MCP a un bot de Orca
├── docs/
│   ├── avalon.md              # Identidad visual, temas, icono y notas de UX móvil
│   ├── ARQUITECTURA.md        # Arquitectura y diseño de la API
│   ├── AUDITORIA.md           # Registro de auditoría de seguridad y fiabilidad
│   └── SEGURIDAD_Y_ROLLBACK.md # Cifrado SQLCipher, copias y guía de recuperación
├── .github/workflows/         # Compilación macOS en la nube del IPA (SideStore / iLoader)
├── Dockerfile & docker-compose.yml # Despliegue endurecido opcional en contenedor
└── tsconfig.base.json
```

---

## Inicio rápido (desarrollo)

Usa una copia y un directorio de datos separados para desarrollo local (nunca apuntes comandos de desarrollo a bases SQLCipher de producción):

```bash
umask 077
npm ci
npm run build
mkdir -p data
test -e data/dev.key || openssl rand -hex 32 > data/dev.key
export KAIROS_DB_KEY_FILE="$PWD/data/dev.key"
export DATA_DIR="$PWD/data" NODE_ENV=development HOST=127.0.0.1
export ADMIN_USERNAME=admin
read -rs -p "Initial dev password: " ADMIN_PASSWORD
export ADMIN_PASSWORD
npm run dev:api
```

En una segunda terminal:

```bash
npm run dev:web
```

### Pruebas y comprobación de tipos

```bash
npm run typecheck
npm test
npm --prefix apps/mobile run typecheck
node --test apps/mobile/tests/*.test.mjs
```

---

## Compilar el IPA de iOS (sin Mac)

1. Abre **Actions → Build Avalon iOS IPA (SideStore)** en [`ak1ta4/Avalon`](https://github.com/ak1ta4/Avalon) y ejecútalo sobre `main` (o publica un tag `v*`).
2. Descarga el artifact **`Avalon-sidestore-ipa`**.
3. Instálalo con **iLoader** o **SideStore**, abre **Avalon** y pulsa **Ajustes → Actualizar widgets**.

Guía completa: [`apps/mobile/README.md`](apps/mobile/README.md).

---

## Seguridad y producción en el homelab

- **Despliegue nativo `systemd`** con credenciales cifradas (`systemd-creds` + TPM2), SQLCipher v4 con WAL cifrado, `UMask=0077`, `NoNewPrivileges=true`, escucha en loopback detrás de **Tailscale Serve HTTPS** y servicio de archivos estáticos web desde `apps/web/dist`.
- **Autenticación y aislamiento:** hash de contraseñas con `scrypt`, 2FA TOTP anti-replay (`totp_last_step`), aislamiento por `user_id` y tokens con ámbitos de mínimo privilegio (`feed`, `expense`, `wol`, `mcp`, `full`).
- **Explorador de archivos endurecido:** oculta directorios de datos privados, `.env*`, claves SSH y enlaces simbólicos que escapen de la raíz; los tickets de vídeo caducan a los 30 minutos y rechazan `X-Kairos-Public: 1` con `403`.
- **Privacidad en WidgetKit:** no se guardan tokens Bearer ni URLs del servidor en `UserDefaults` ni en el JSON compartido del App Group; el snapshot completo permanece bajo `.completeFileProtection`.

---

## Índice de documentación

- [`docs/avalon.md`](docs/avalon.md) — Identidad visual, temas, icono nocturno y notas de UX
- [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md) — Arquitectura completa y modelo de datos
- [`docs/AUDITORIA.md`](docs/AUDITORIA.md) — Auditoría histórica de seguridad y fiabilidad
- [`docs/SEGURIDAD_Y_ROLLBACK.md`](docs/SEGURIDAD_Y_ROLLBACK.md) — Cifrado SQLCipher v4, copias y rollback
- [`apps/mobile/README.md`](apps/mobile/README.md) — Compilaciones iOS en la nube, widgets e instalación con SideStore/iLoader
- [`infra/ios-shortcut-apple-pay.md`](infra/ios-shortcut-apple-pay.md) — Automatización de gastos con Apple Pay y Doble toque trasero
- [`infra/ios-shortcut-wol.md`](infra/ios-shortcut-wol.md) — Atajo de Wake-on-LAN
- [`infra/cloudflare-tunnel.md`](infra/cloudflare-tunnel.md) — Guía de Cloudflare Tunnel con red dividida
- [`infra/orca-mcp-setup.md`](infra/orca-mcp-setup.md) — Configuración de MCP para bots de Orca
- [`infra/tintero-agent/README.md`](infra/tintero-agent/README.md) — Agente local de control de motores IA

---

## Identificadores internos de compatibilidad

Para no romper sesiones activas, widgets iOS instalados, `systemd`, la sincronización con **Mado** ni las actualizaciones sideloaded mediante iLoader/SideStore, se conservan intencionalmente algunos identificadores técnicos heredados:

| Capa | Identificador(es) conservado(s) |
| --- | --- |
| Bundle iOS / App Group / esquema URL | `com.akit4.kairos`, `group.com.akit4.kairos`, `kairos://avisos` |
| Workspaces y variables de entorno | `@kairos/*`, `KAIROS_DB_KEY_FILE`, `KAIROS_MCP_TOKEN`, `X-Kairos-Public` |
| Servicio del host y ruta de base de datos | `kairos.service`, `/srv/datos/kairos` |
| Target de extensión de widgets | `KairosWidgets.appex` *(mostrado al usuario como **Avalon Widgets**)* |
