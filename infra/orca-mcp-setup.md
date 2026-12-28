# Conectar `@kairos/mcp` a un bot dedicado en Orca

El servidor MCP fino (`apps/mcp`) expone 7 herramientas sobre la API REST de Kairos usando un token personal ligado exclusivamente al `user_id` del dueño:

- `list_subscriptions`
- `get_monthly_summary_eur`
- `get_upcoming_charges`
- `add_or_update_subscription`
- `list_reminders`
- `create_reminder`
- `wake_pc`

## 1. Compilar `@kairos/mcp` en el homelab

Desde la raíz del repositorio:

```bash
npm install
npm run build:shared
npm run build:mcp
```

Esto genera `apps/mcp/dist/index.js`.

## 2. Generar un token `mcp` en Kairos

1. Inicia sesión en Kairos con tu cuenta de dueño (`admin`).
2. Ve a **Ajustes -> API Tokens** y crea un token con scope **`mcp`** (por ejemplo, `Orca Kairos Bot`).
3. Guarda el valor en `KAIROS_MCP_TOKEN`.

## 3. Registrar el MCP en un bot de Orca

```bash
orca bot tools add <nombre-bot> \
  --type mcp \
  --name kairos \
  --command "node" \
  --args "/home/orca/orca/workspaces/recordatorios-suscripciones/main/apps/mcp/dist/index.js" \
  --env "KAIROS_API_URL=http://127.0.0.1:3080" \
  --env "KAIROS_MCP_TOKEN=<TU_TOKEN_MCP>"
```

### Configuración equivalente en JSON (para clientes MCP estándar)

```json
{
  "mcpServers": {
    "kairos": {
      "command": "node",
      "args": [
        "/home/orca/orca/workspaces/recordatorios-suscripciones/main/apps/mcp/dist/index.js"
      ],
      "env": {
        "KAIROS_API_URL": "http://127.0.0.1:3080",
        "KAIROS_MCP_TOKEN": "<TU_TOKEN_MCP>"
      }
    }
  }
}
```

## 4. Verificación rápida

- Si falta `KAIROS_MCP_TOKEN`, el servidor devuelve un error claro indicando cómo crearlo.
- Si el token fue revocado o no tiene permisos, devuelve el detalle exacto (`401 Unauthorized` / `403 Forbidden`).
- El bot jamás puede leer suscripciones ni recordatorios de otros usuarios de Kairos.
