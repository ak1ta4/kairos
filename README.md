<p align="center">
  <img src="assets/avalon-logo.svg" width="144" height="144" alt="Avalon — Tower of Avalon Logo" />
</p>

<h1 align="center">Avalon</h1>

<p align="center">
  <strong>Self-Hosted Personal Hub for Homelab Control, Devices, Subscriptions &amp; Synced Reminders</strong><br />
  Live Telemetry · Remote TOTP Terminal · Universal HLS Video · Subscriptions &amp; Quick Expenses · Native iOS + Interactive Widgets · MCP
</p>

<p align="center">
  <img src="https://img.shields.io/badge/iOS-Expo%2058%20%7C%20WidgetKit-0D1320?style=flat-square&logo=apple&logoColor=F2F0EA" alt="iOS Expo 58 & WidgetKit" />
  <img src="https://img.shields.io/badge/API-Node%2024%20%7C%20Hono-D9B266?style=flat-square&logo=nodedotjs&logoColor=0E1014" alt="Node 24 & Hono" />
  <img src="https://img.shields.io/badge/DB-SQLCipher%20v4-3A5E96?style=flat-square&logo=sqlite&logoColor=white" alt="SQLCipher v4" />
  <img src="https://img.shields.io/badge/Web-React%20%7C%20Vite-111827?style=flat-square&logo=react&logoColor=D9B266" alt="React & Vite" />
  <img src="https://img.shields.io/badge/Video-Apple%20HLS%20(fMP4)-1A2438?style=flat-square&logo=ffmpeg&logoColor=F2F0EA" alt="HLS via ffmpeg" />
  <img src="https://img.shields.io/badge/Version-1.0.12-FE8019?style=flat-square" alt="Avalon iOS 1.0.12" />
</p>

---

**Avalon** (inspired by the *Tower of Avalon* from Fate/Grand Order) consolidates homelab control, device management, file browsing with universal video playback, recurring payments in EUR, synced reminders, and a scoped AI/MCP bridge inside one self-hosted TypeScript monorepo — served over encrypted **SQLCipher v4** and **Tailscale HTTPS**, with a native iOS client compiled in the cloud for **SideStore / iLoader** (zero Mac required).

## Features

- **Homelab Control (`admin` · Tailscale / LAN)** — Live host telemetry (`RAM`, `CPU`, `GPU`, thermals, load averages, disks, backups/snapshots) with a redesigned **Rendimiento y Temperaturas** detail sheet (3 KPI strip, memory/swap card, CPU load columns, thermal sensor bars, dedicated GPU VRAM card), Wazuh / Suricata / ClamAV / Fail2ban inspection, drag-reorderable quick shortcuts (`/api/preferences`), UDP **Wake-on-LAN**, Docker actions via privileged Unix helper, and SSH-free **Motor Tintero** control (`infra/tintero-agent`).
- **Devices & File Explorer (`admin`)** — Clean status overview for `Homelab` and `PC Principal`, saved snippets, **TOTP-gated remote terminal** (anti-replay `totp_last_step`, ephemeral 15-minute sessions), and a root-jailed file browser with:
  - **`Todo / Fotos / Vídeos`** filter pills with live counts and grid/list views.
  - **Universal video playback on iOS:** direct Range `206` streaming for native MP4/M4V/MOV (`h264` / `hevc hvc1`), and **Apple-native fMP4 HLS** (`index.m3u8` + `init.mp4` + `seg_XXXXX.m4s`) via `ffmpeg`/`ffprobe` for `.mkv` (including AC3/DTS/Opus audio and H.264 10-bit Hi10p), `.avi`, `.webm`, `.wmv`, `.flv`, `.mts`, `.m2ts`, `.mpg`, `.ogv`, and `.3gp`.
  - Short-lived CSPRNG stream tickets (zero Bearer tokens in URLs, blocked with `403` on the public entry header).
- **Subscriptions & Quick Expenses (EUR)** — Spiral calendar UI, 35+ brand icons, one-tap presets, CSV/email import, smooth staggered animations on iOS, and instant **Apple Pay / Back Tap** expense ingestion (`POST /api/expenses/quick`).
- **Reminders & Synced Feed (`admin`)** — No editable quick-note clutter in clients (`/api/note` remains in API for desktop integrations). Clean single **`Fecha`** button placed right beside priority chips (empty by default, no «Sin fecha» label). Long-press anywhere on a row to drag-reorder with a live top-layer insertion seam indicator (`ReminderDropIndicator`), tap text to edit or delete, and serve `/api/feed/text` with **`ETag` / `304 Not Modified`** for **Mado** (Windows 11) and **Quickshell** (Arch Linux).
- **AI Assistant & MCP (`apps/mcp`)** — OpenAI-compatible `/api/ai/ask` and `/api/ai/status` with per-user daily caps, plus a thin stdio MCP server exposing **9 scoped tools** to Orca bots.
- **Native iOS App + Interactive Widgets (`apps/mobile`, `1.0.12`)** — Expo SDK 58 / React Native + Reanimated + Swift WidgetKit:
  - Centered `1:1` **nocturnal Tower of Avalon** icon and splash (`#050914`).
  - **4 persistent themes** (dark & light): `Clásico` (default graphite + orange), `Avalon` (deep sapphire-obsidian `#0D1320 → #05080F` + champagne gold `#D9B266`), `Niebla`, and `Brasa` over a 3-layer atmospheric `LiquidBackdrop` with subtle vignette.
  - Lock Screen reminder circles (`14 pt`) with instant `.invalidatableContent()` feedback, **`checkmark.circle.fill` + strikethrough + `Hecho`** confirmation state held for `2,2 s`, automatic timeline removal promoting the backup reminder, `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` Keychain session persistence, and `kairos://avisos` deep link.

---

## Visual Identity & Themes (`1.0.12`)

| Theme | Dark Backdrop | Light Backdrop | Dark Accent | Light Accent |
| --- | --- | --- | --- | --- |
| **Clásico** *(default)* | `#26262B` → `#0E0E11` | `#F5F5F7` → `#EFEFF2` | `#FE8019` | `#D65D0E` |
| **Avalon** | `#0D1320` → `#05080F` | `#F5F2EB` → `#E7E2D6` | `#D9B266` | `#8B6520` |
| **Niebla** | `#172929` → `#0F1A1A` | `#F2F6F5` → `#E5EEEC` | `#64CFC0` | `#0E7A6E` |
| **Brasa** | `#281E24` → `#1A1317` | `#F9F5F2` → `#EFE7E1` | `#EC8A6B` | `#B54C2E` |

See [`docs/avalon.md`](docs/avalon.md) for contrast measurements, icon specs, and interaction details.

---

## Repository Structure

```text
Avalon/
├── assets/
│   ├── avalon-logo.svg        # Rounded nocturnal Tower of Avalon logo (README)
│   └── avalon-logo.png        # 512×512 PNG logo
├── packages/
│   └── shared/                # TypeScript + Zod schemas, EUR math & feed builder
├── apps/
│   ├── api/                   # Node 24 + Hono + SQLCipher v4 + HLS file streamer
│   ├── web/                   # React 18 + Vite + Tailwind web cockpit
│   ├── mobile/                # Expo SDK 58 iOS client + Swift WidgetKit extension
│   └── mcp/                   # Thin stdio MCP server (9 tools) for Orca bots
├── infra/
│   ├── security/              # Hardening, migration, recovery & helper unit files
│   ├── tintero-agent/         # Zero-dependency LAN HTTP agent for Tintero/AI engines
│   ├── Caddyfile.example      # Split-network reverse proxy template
│   ├── cloudflare-tunnel.md   # Public entry setup for secondary user
│   ├── ios-shortcut-*.md      # Apple Pay, Back Tap & Wake-on-LAN Shortcuts guides
│   └── orca-mcp-setup.md      # Connecting the MCP server to an Orca bot
├── docs/
│   ├── avalon.md              # Visual identity, themes, icon & mobile UX notes
│   ├── ARQUITECTURA.md        # Architecture & API design
│   ├── AUDITORIA.md           # Security & reliability audit log
│   └── SEGURIDAD_Y_ROLLBACK.md # SQLCipher encryption, backups & recovery guide
├── .github/workflows/         # Cloud macOS IPA builds (SideStore / iLoader)
├── Dockerfile & docker-compose.yml # Optional hardened container deployment
└── tsconfig.base.json
```

---

## Quick Start (Development)

Use a separate checkout/data directory for local development (never point dev commands at production SQLCipher databases):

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

In a second terminal:

```bash
npm run dev:web
```

### Tests & Typechecks

```bash
npm run typecheck
npm test
npm --prefix apps/mobile run typecheck
node --test apps/mobile/tests/*.test.mjs
```

---

## Building the iOS IPA (No Mac Required)

1. Open **Actions → Build Avalon iOS IPA (SideStore)** in [`ak1ta4/Avalon`](https://github.com/ak1ta4/Avalon) and run it on `feat/cifrado-db-sqlcipher` (or push a `v*` tag).
2. Download the **`Avalon-sidestore-ipa`** artifact.
3. Install via **iLoader** or **SideStore**, open **Avalon**, and tap **Ajustes → Actualizar widgets**.

Full guide: [`apps/mobile/README.md`](apps/mobile/README.md).

---

## Security & Homelab Production

- **Native `systemd` deployment** using encrypted credentials (`systemd-creds` + TPM2), SQLCipher v4 with encrypted WAL, `UMask=0077`, `NoNewPrivileges=true`, loopback binding behind **Tailscale Serve HTTPS**, and static web serving from `apps/web/dist`.
- **Auth & Isolation:** `scrypt` password hashing, anti-replay TOTP 2FA (`totp_last_step`), per-user `user_id` isolation, and least-privilege token scopes (`feed`, `expense`, `wol`, `mcp`, `full`).
- **Hardened File Explorer:** hides private data directories, `.env*`, SSH keys, and escaping symlinks; video tickets expire in 30 minutes and reject `X-Kairos-Public: 1` with `403`.
- **WidgetKit Privacy:** no Bearer tokens or server URLs stored in `UserDefaults` or the shared App Group JSON; full snapshot stays under `.completeFileProtection`.

---

## Documentation Index

- [`docs/avalon.md`](docs/avalon.md) — Visual identity, themes, nocturnal icon & UX notes
- [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md) — Full architecture & data model
- [`docs/AUDITORIA.md`](docs/AUDITORIA.md) — Historical security & reliability audit
- [`docs/SEGURIDAD_Y_ROLLBACK.md`](docs/SEGURIDAD_Y_ROLLBACK.md) — SQLCipher v4 encryption, backups & rollback
- [`apps/mobile/README.md`](apps/mobile/README.md) — Cloud iOS builds, widgets & SideStore/iLoader install
- [`infra/ios-shortcut-apple-pay.md`](infra/ios-shortcut-apple-pay.md) — Apple Pay & Back Tap expense automation
- [`infra/ios-shortcut-wol.md`](infra/ios-shortcut-wol.md) — Wake-on-LAN Shortcut
- [`infra/cloudflare-tunnel.md`](infra/cloudflare-tunnel.md) — Split-network Cloudflare Tunnel guide
- [`infra/orca-mcp-setup.md`](infra/orca-mcp-setup.md) — MCP setup for Orca bots
- [`infra/tintero-agent/README.md`](infra/tintero-agent/README.md) — Local AI engine control agent

---

## Internal Compatibility Identifiers

To avoid breaking active sessions, installed iOS widgets, `systemd`, **Mado** sync, and sideloaded upgrades via iLoader/SideStore, a small set of legacy internal technical identifiers are intentionally preserved under the hood:

| Layer | Preserved identifier(s) |
| --- | --- |
| iOS bundle / App Group / URL scheme | `com.akit4.kairos`, `group.com.akit4.kairos`, `kairos://avisos` |
| Workspaces & env vars | `@kairos/*`, `KAIROS_DB_KEY_FILE`, `KAIROS_MCP_TOKEN`, `X-Kairos-Public` |
| Host service & database path | `kairos.service`, `/srv/datos/kairos` |
| Widget extension target | `KairosWidgets.appex` *(displayed to users as **Avalon Widgets**)* |

*Note: Active development and `1.0.12` releases live on `feat/cifrado-db-sqlcipher`; merging into `main` is kept explicit.*
