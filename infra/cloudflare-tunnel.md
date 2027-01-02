# Exponer Avalon con Cloudflare Tunnel (0 puertos abiertos)

Cloudflare Tunnel (`cloudflared`) publica el subdominio público de Avalon para el usuario secundario y el iPhone fuera de casa **sin abrir puertos en el router**. La decisión de acceso no depende de la IP remota ni de cabeceras públicas de Cloudflare: el túnel apunta a una entrada pública local de Caddy en `127.0.0.1:3091`, con allowlist estricta de API y marcado obligatorio `X-Kairos-Public: 1`.

## 1. Crear el túnel en Cloudflare Zero Trust (preparado, aún sin publicar)

1. En **Cloudflare Zero Trust -> Networks -> Tunnels**, crea un túnel llamado `kairos-homelab`.
2. Instala `cloudflared` en el homelab (o ejecútalo como contenedor Docker con el token del túnel).
3. Añade un **Public Hostname**:
   - **Subdomain / Domain:** `kairos.akit4.com`
   - **Service:** `http://127.0.0.1:3091` (entrada pública local de Caddy)

No apuntes el túnel directamente a la API (`127.0.0.1:3080`). La entrada pública solo debe ser Caddy en `127.0.0.1:3091`, que:

- Solo escucha en loopback local y acepta únicamente las rutas de salud, auth, pagos (`subscriptions` y `expenses`) e IA. El resto de `/api/*` devuelve `403`.
- Elimina cualquier `X-Kairos-Public` entrante y marca todas las peticiones proxificadas con `X-Kairos-Public: 1`.
- No usa `remote_ip`, `CF-Connecting-IP` ni otras cabeceras de Cloudflare para decidir el acceso.

La API, al recibir `X-Kairos-Public: 1`, bloquea el login y cualquier sesión o token con rol `admin` (además de mantener sus comprobaciones de rol habituales). El acceso privado de `admin` no pasa por esta entrada: se hace desde LAN o Tailscale directamente contra la API privada (`127.0.0.1:3080`) o su proxy privado.

## 2. Variables de entorno recomendadas en Avalon (`.env`)

```env
PUBLIC_ORIGIN=https://kairos.akit4.com
COOKIE_SECURE=true
```

## 3. Reglas WAF recomendadas en Cloudflare (plan gratuito)

La allowlist efectiva es la de Caddy en `127.0.0.1:3091`. Las reglas WAF son una capa extra de defensa en profundidad, no la base de la política:

1. **Bloquear rutas administrativas desde Internet:**
   - Expression: `(http.request.uri.path starts_with "/api/control/") or (http.request.uri.path starts_with "/api/devices/") or (http.request.uri.path starts_with "/api/files/") or (http.request.uri.path starts_with "/api/reminders/") or (http.request.uri.path starts_with "/api/mcp/") or (http.request.uri.path starts_with "/api/users/")`
   - Action: **Block**

2. **Filtro geográfico opcional (por ejemplo, solo España):**
   - Expression: `(http.host eq "kairos.akit4.com") and (ip.geoip.country ne "ES")`
   - Action: **Block** (o **Managed Challenge** si viajas).

## 4. Seguridad adicional y Atajo Apple Pay
- Activa **TOTP (2FA)** en la cuenta `admin` desde **Ajustes -> Seguridad**. Al activarlo se revocan automáticamente el resto de sesiones activas.
- Usa contraseñas largas y únicas para cada usuario (`scrypt` en backend).
- Mantén la API privada (`3080`) fuera de Internet y no publiques un túnel directo a ella.
- **Atajo Apple Pay:** como la entrada pública rechaza tokens `admin`, la cuenta `admin` debe apuntar a Tailscale HTTPS (`https://homelab.tail856851.ts.net:3080/api/expenses/quick`) con un token de ámbito `expense`. Una cuenta secundaria (`role: 'user'`) sí puede usar `https://kairos.akit4.com/api/expenses/quick` cuando el túnel esté publicado.
