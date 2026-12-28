# Tintero Agent (Remote Control without SSH)

Zero-dependency Node 24 HTTP daemon that exposes `systemctl --user start|stop|is-active tintero.service` over LAN with Bearer token auth so Kairos can start/stop Tintero without SSH keys.

## Endpoints

All requests require `Authorization: Bearer <TINTERO_AGENT_TOKEN>`:

- `GET /status` → `{ ok, service, active, state }`
- `POST /start` → starts `tintero.service`
- `POST /stop` → stops `tintero.service`

## Installation (on the PC running Tintero)

1. Copy `tintero-agent.mjs` to `~/bin/tintero-agent.mjs`:
   ```bash
   mkdir -p ~/bin ~/.config/systemd/user
   cp tintero-agent.mjs ~/bin/tintero-agent.mjs
   chmod +x ~/bin/tintero-agent.mjs
   ```

2. Create `~/.config/tintero-agent.env` with a strong token:
   ```bash
   cat <<'EOF' > ~/.config/tintero-agent.env
   TINTERO_AGENT_TOKEN=replace-with-random-secret
   EOF
   chmod 600 ~/.config/tintero-agent.env
   ```

3. Install and enable the systemd user unit:
   ```bash
   cp tintero-agent.service ~/.config/systemd/user/tintero-agent.service
   systemctl --user daemon-reload
   systemctl --user enable --now tintero-agent.service
   ```

4. Configure Kairos `.env` on the server:
   ```env
   TINTERO_URL=http://192.168.1.100:8085
   TINTERO_AGENT_URL=http://192.168.1.100:8086
   TINTERO_AGENT_TOKEN=replace-with-random-secret
   ```
