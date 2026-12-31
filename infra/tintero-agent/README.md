# Tintero Agent (control remoto sin SSH)

Demonio HTTP Node 24 sin dependencias que expone el control de los motores locales (Tintero, llama-server, Strata y Ollama) y de los perfiles de cuantización por LAN con autenticación Bearer, para que Kairos pueda arrancar y parar Tintero sin claves SSH.

La distribución es **local y empaquetada desde este directorio del repo** (`infra/tintero-agent/`): no hay descargas remotas en la instalación ni en la actualización. El agente no se autoactualiza desde la red; `/self-update` responde `410 Gone`.

## Contrato de control

Todas las peticiones requieren `Authorization: Bearer <TINTERO_AGENT_TOKEN>`:

- `GET /status` → estado del servicio/motores y última acción.
- `POST /start` → arranca Tintero.
- `POST /stop` → para Tintero.
- `GET /logs` → últimas líneas del log de acciones y diagnóstico del host.
- `POST /model` con `{ "profile": "iq3" | "q4" }` → cambia el perfil activo.
- `POST /engine` con `{ "engine": "tintero" | "llama" | "strata" | "ollama", "action": "start" | "stop" }` → controla un motor.

Las respuestas y el uso de `TINTERO_AGENT_URL` / `TINTERO_AGENT_TOKEN` desde Kairos no cambian. El puerto por defecto sigue siendo `:8086`.

## Paquete local

Los archivos necesarios están en `infra/tintero-agent/`:

- `tintero-agent.mjs`: agente.
- `tintero-agent.service`: unidad systemd de usuario para Linux.
- `install-windows.ps1`: instalador/actualizador local para Windows 11.
- `install-linux.sh`: instalador/actualizador local para Linux con systemd de usuario.

Copia el directorio completo del repo al equipo destino (o cópialo desde una copia local de confianza) y ejecuta el instalador correspondiente. Los instaladores no descargan nada por red y no crean secretos salvo que el usuario los introduzca o cree explícitamente.

## Instalación nueva en Linux

1. Copia el paquete local del repo y crea el token localmente (no lo guardes en Git):
   ```bash
   cd infra/tintero-agent
   ./install-linux.sh
   ```
   Si `~/.config/tintero-agent.env` no existe, el script se detiene sin crear secretos y te indica cómo continuar:
   ```bash
   cat <<'EOF' > ~/.config/tintero-agent.env
   TINTERO_AGENT_TOKEN=replace-with-random-secret
   EOF
   chmod 600 ~/.config/tintero-agent.env
   systemctl --user daemon-reload
   systemctl --user enable --now tintero-agent.service
   ```

2. El script instala `~/bin/tintero-agent.mjs` y `~/.config/systemd/user/tintero-agent.service`; también puedes hacerlo a mano copiando esos dos archivos del repo con `install`/`cp`, sin descargas.

3. Configura Kairos `.env` en el servidor solo con valores locales:
   ```env
   TINTERO_URL=http://192.168.1.100:8085
   TINTERO_AGENT_URL=http://192.168.1.100:8086
   TINTERO_AGENT_TOKEN=replace-with-random-secret
   ```

## Instalación nueva en Windows 11

1. Copia el directorio `infra/tintero-agent/` del repo al PC Windows (por ejemplo, a una carpeta local) y abre PowerShell como Administrador **en esa carpeta**, ya que el instalador modifica el firewall y una tarea programada:
   ```powershell
   .\install-windows.ps1
   ```
   No se pasa el token por parámetro ni queda escrito en el CMD. Si no existe configuración previa, el instalador lo pide con entrada oculta (`Read-Host -AsSecureString`). También puedes indicar el paquete con `-PackageDir "C:\ruta\al\paquete"`; debe contener `tintero-agent.mjs`.

2. El instalador copia `tintero-agent.mjs` localmente a `%USERPROFILE%\bin\tintero-agent\`, guarda la configuración fuera del repo en `%APPDATA%\tintero-agent\agent.env` con ACL privada del usuario actual (sin herencia) y crea los lanzadores `run-agent.cmd`/`run-agent.vbs`. El CMD solo ejecuta `node --env-file="%APPDATA%\tintero-agent\agent.env" ...` sin secretos. Después registra la tarea `KairosTinteroAgent` y la regla de firewall. No usa `Invoke-WebRequest` ni ninguna URL remota.

3. Comprueba el estado local tras la instalación (el propio instalador llama a `http://127.0.0.1:8086/status` leyendo el token del archivo env en memoria).

## Migración desde instalaciones existentes

### Windows

1. No uses el antiguo `/self-update` ni la URL HTTP antigua: en versiones nuevas ese endpoint responde `410` y no descarga código.
2. Lleva el paquete local actualizado de `infra/tintero-agent/` al PC y ejecuta de nuevo `.\install-windows.ps1` desde esa carpeta, sin argumentos de token.
3. Si ya existe `%APPDATA%\tintero-agent\agent.env`, el instalador reutiliza esa configuración sin pedir ni sobrescribir el token y vuelve a aplicar la ACL privada. Si no existe (por ejemplo, una instalación antigua que guardaba el token en `run-agent.cmd`), pide el token con entrada oculta; introduce el mismo token que usa Kairos. El lanzador `run-agent.cmd` anterior se sobrescribe con la versión sin token.
4. El instalador detiene solo los procesos `node.exe` cuyo línea de comandos incluye la ruta exacta `%USERPROFILE%\bin\tintero-agent\tintero-agent.mjs`, no otros procesos Node del equipo. Después sobrescribe el agente, mantiene la carpeta de datos/estado y vuelve a registrar tarea y firewall con los mismos nombres. No hace falta cambiar la URL ni el token en Kairos.
5. Si usabas un lanzador antiguo distinto (`run-agent.ps1`), el instalador deja los lanzadores `run-agent.cmd`/`run-agent.vbs` como los únicos usados por la tarea programada; revisa que no quede una tarea manual apuntando al lanzador viejo.

### Linux

1. Lleva el paquete local actualizado de `infra/tintero-agent/` al equipo y ejecuta `./install-linux.sh` (o copia a mano `tintero-agent.mjs` a `~/bin/tintero-agent.mjs` y `tintero-agent.service` a `~/.config/systemd/user/tintero-agent.service`).
2. Conserva `~/.config/tintero-agent.env` existente: el script no lo lee, no lo sobrescribe y no imprime el token. Si la instalación anterior usaba otra ruta, ajusta `ExecStart` en la unidad o mueve el archivo a `~/bin/tintero-agent.mjs`.
3. Recarga y reinicia el servicio de usuario:
   ```bash
   systemctl --user daemon-reload
   systemctl --user restart tintero-agent.service
   systemctl --user status tintero-agent.service
   ```
4. No cambian `TINTERO_AGENT_URL` ni `TINTERO_AGENT_TOKEN` en Kairos ni el puerto `:8086`.

## Pruebas aisladas

Las pruebas locales no ejecutan comandos sobre servicios ni equipos y usan solo loopback/temporales:

```bash
node --test infra/tintero-agent/*.test.mjs
```
