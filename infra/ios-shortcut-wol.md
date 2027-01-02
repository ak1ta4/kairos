# Atajo de iOS (Shortcuts) para Wake-on-LAN (Pantalla de bloqueo y Siri)

Este atajo envía `POST /api/control/wol` al homelab usando un token dedicado con scope `wol` (solo `admin`).

## 1. Crear el token `wol` en Avalon

1. Inicia sesión en Avalon como `admin`.
2. Ve a **Ajustes -> API Tokens**.
3. Crea un token llamado `iPhone WoL` con scope **`wol`**.
4. Copia el token generado (solo se muestra una vez).

## 2. Crear el Atajo en el iPhone

1. Abre la app **Atajos (Shortcuts)** y pulsa **+**.
2. Renombra el atajo a **`Encender PC`** (ese será el comando exacto para Siri: *"Oye Siri, encender PC"*).
3. Añade la acción **Obtener contenido de URL (Get Contents of URL)**:
   - **URL:** `http://<IP-LAN-O-TAILSCALE-HOMELAB>:3080/api/control/wol`
     *(o `https://kairos.tudominio.com/api/control/wol` si estás conectado a tu LAN/Tailscale y Caddy lo permite)*
   - **Método:** `POST`
   - **Cabeceras (Headers):**
     - `Authorization`: `Bearer <TU_TOKEN_WOL>`
     - `Content-Type`: `application/json`
4. *(Opcional)* Añade **Mostrar notificación (Show Notification)**:
   - Título: `Avalon WoL`
   - Texto: `Paquete mágico enviado al PC` (o el contenido de la respuesta JSON).

## 3. Añadir a la pantalla de bloqueo

1. Mantén pulsada la pantalla de bloqueo del iPhone -> **Personalizar -> Pantalla de bloqueo**.
2. Añade un widget de **Atajos** (o el botón inferior de acceso rápido en iOS 18+).
3. Selecciona **`Encender PC`**.

> **Nota de seguridad:** `/api/control/wol` está bloqueado desde Internet público en Caddy/Cloudflare. Fuera de casa, activa **Tailscale** en el iPhone antes de lanzar el atajo.
