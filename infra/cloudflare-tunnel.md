# Exponer Kairos con Cloudflare Tunnel (0 puertos abiertos)

Cloudflare Tunnel (`cloudflared`) permite publicar Kairos para la otra persona y para tu iPhone fuera de casa **sin abrir puertos en el router** y manteniendo `/api/control/*` y `/api/mcp/*` accesibles **solo desde LAN o Tailscale**.

## 1. Crear el túnel en Cloudflare Zero Trust

1. En **Cloudflare Zero Trust -> Networks -> Tunnels**, crea un túnel llamado `kairos-homelab`.
2. Instala `cloudflared` en el homelab (o ejecútalo como contenedor Docker con el token del túnel).
3. Añade un **Public Hostname**:
   - **Subdomain / Domain:** `kairos.tudominio.com`
   - **Service:** `http://127.0.0.1:3080` (o `https://127.0.0.1:443` si pasas por Caddy con `noTLSVerify: true`).

> Si apuntas directamente a `http://127.0.0.1:3080`, bloquea `/api/control/*` y `/api/mcp/*` en Cloudflare WAF (paso 3). Si apuntas a Caddy, la regla `@public_blocked` de [`Caddyfile.example`](./Caddyfile.example) también los bloqueará porque el tráfico del túnel entra como tráfico público/proxy.

## 2. Variables de entorno recomendadas en Kairos (`.env`)

```env
PUBLIC_ORIGIN=https://kairos.tudominio.com
COOKIE_SECURE=true
```

## 3. Reglas WAF recomendadas en Cloudflare (plan gratuito)

En **Cloudflare Dashboard -> Security -> WAF -> Custom rules**:

1. **Bloquear `/api/control/*` y `/api/mcp/*` desde Internet (obligatoria si no pasas por Caddy):**
   - Expression: `(http.request.uri.path starts_with "/api/control/") or (http.request.uri.path starts_with "/api/mcp/")`
   - Action: **Block**
   - Resultado: Wake-on-LAN y MCP solo funcionan desde LAN local o Tailscale (`http://100.x.y.z:3080` o tu dominio interno).

2. **Filtro geográfico opcional (por ejemplo, solo España):**
   - Expression: `(http.host eq "kairos.tudominio.com") and (ip.geoip.country ne "ES")`
   - Action: **Block** (o **Managed Challenge** si viajas).

## 4. Seguridad adicional
- Activa **TOTP (2FA)** en la cuenta `admin` desde **Ajustes -> Seguridad**.
- Usa contraseñas largas y únicas para cada usuario (`scrypt` en backend).
