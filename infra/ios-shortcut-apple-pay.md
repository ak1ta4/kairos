# Atajos de iOS para Gastos Rápidos (Apple Pay y Doble toque trasero)

Esta guía configura dos automatizaciones en iPhone (sin necesidad de PSD2 ni credenciales bancarias) que envían tus gastos diarios directamente a **`POST /api/expenses/quick`** usando un token de mínimo privilegio con scope **`expense`**.

> **Seguridad del scope `expense`:** Un token con scope `expense` **solo** puede registrar gastos en `POST /api/expenses/quick`. No puede leer tus suscripciones, notas, recordatorios, tokens, IA ni controlar el homelab (`/api/control/*`).

---

## Parte A — Automatización automática con Apple Pay (`Transacción de Wallet`)

Cada vez que pagues con Apple Pay en iPhone o Apple Watch, iOS enviará comercio e importe a Kairos de forma transparente (0 toques).

### Paso 1 — Generar un token dedicado con scope `expense`
1. Abre Kairos (en iPhone o en la web) y ve a **Ajustes → Tokens de API** (o la tarjeta **Atajos iOS · Apple Pay**).
2. Crea un token llamado `iPhone Apple Pay` con scope **`expense`**.
3. Copia el token generado (`krs_expense_...`); solo se muestra una vez.

### Paso 2 — Crear la automatización de Wallet en iOS
1. Abre la app **Atajos (Shortcuts)** → pestaña **Automatización** → pulsa **`+`**.
2. Selecciona el disparador **Transacción (Transaction / Transacción de Wallet)**.
3. Elige las tarjetas de Apple Pay que quieras registrar (o todas), selecciona **Ejecutar inmediatamente** (desactiva *"Confirmar antes de ejecutar"*) y pulsa **Siguiente** → **Nueva automatización vacía**.

### Paso 3 — Configurar la petición `POST /api/expenses/quick`
1. Pulsa **Añadir acción** y busca **Obtener contenido de URL (Get Contents of URL)**.
2. Configura los campos exactos:
   - **URL:**
     - Con Cloudflare Tunnel (recomendado para funcionar fuera de casa sin VPN): `https://kairos.tudominio.com/api/expenses/quick`
     - Solo LAN / Tailscale: `http://<IP-LAN-O-TAILSCALE>:3080/api/expenses/quick`
   - **Método:** `POST`
   - **Cabeceras (Headers):**
     - `Authorization`: `Bearer <TU_TOKEN_EXPENSE>`
     - `Content-Type`: `application/json`
   - **Cuerpo de la solicitud (Request Body):** `JSON` con estas 3 claves:
     - `merchant` *(Texto)* → toca el campo y selecciona la variable mágica **`Comercio` (Merchant)** del disparador de Transacción.
     - `amount` *(Texto)* → selecciona la variable mágica **`Importe` (Amount)** (Kairos entiende automáticamente formatos como `"14,50 €"`, `"14.50 EUR"` o `14.5`).
     - `source` *(Texto)* → escribe literalmente `apple_pay`.

### Paso 4 — Confirmación visual opcional
1. *(Opcional)* Añade la acción **Mostrar notificación (Show Notification)**:
   - **Título:** `Kairos · Gasto registrado`
   - **Texto:** `Comercio · Importe` (usando las mismas variables de la transacción).
2. Pulsa **OK** para guardar.

### Paso 5 — Probar la automatización
1. Puedes verificar el endpoint desde terminal antes del próximo pago con Apple Pay:
   ```bash
   curl -X POST https://kairos.tudominio.com/api/expenses/quick \
     -H "Authorization: Bearer <TU_TOKEN_EXPENSE>" \
     -H "Content-Type: application/json" \
     -d '{"merchant":"Mercadona","amount":"23,40 €","source":"apple_pay"}'
   ```
2. Comprueba en Kairos (**Pagos → Gastos rápidos del mes** y en el punto naranja del calendario) que aparece `Mercadona` categorizado automáticamente en `Supermercado` y elimina el gasto de prueba.

---

## Parte B — Gasto rápido con Doble toque trasero (`Back Tap`)

Ideal para pagos en efectivo, Bizum o tarjetas físicas en 2 segundos sin abrir la app.

### Paso 1 — Crear el Atajo `Gasto rápido Kairos`
1. Abre **Atajos** → pestaña **Atajos** → pulsa **`+`** y renómbralo a **`Gasto rápido Kairos`**.
2. Añade la acción **Solicitar entrada (Ask for Input)**:
   - Tipo: **Texto**
   - Indicación: `Gasto (ej. Mercadona 23,40 o Café 2,20)`

### Paso 2 — Enviar texto libre a `POST /api/expenses/quick`
1. Añade **Obtener contenido de URL (Get Contents of URL)**:
   - **URL:** `https://kairos.tudominio.com/api/expenses/quick` *(o tu IP Tailscale/LAN)*
   - **Método:** `POST`
   - **Cabeceras:**
     - `Authorization`: `Bearer <TU_TOKEN_EXPENSE>`
     - `Content-Type`: `application/json`
   - **Cuerpo (JSON):**
     - `text` *(Texto)* → variable mágica **`Entrada proporcionada` (Provided Input)**
     - `source` *(Texto)* → `shortcut`
2. *(Opcional)* Añade **Mostrar notificación** con título `Gasto guardado` y cuerpo `Entrada proporcionada`.

### Paso 3 — Vincularlo al Doble toque trasero del iPhone
1. Abre **Ajustes de iOS → Accesibilidad → Tocar → Tocar atrás (Back Tap)**.
2. Elige **Tocar dos veces** (o **Tocar tres veces**).
3. Baja hasta la sección **Atajos** y selecciona **`Gasto rápido Kairos`**.

### Paso 4 — Usar también con Siri o Botón de Acción
- **Siri:** *"Oye Siri, gasto rápido Kairos"* → dicta *"Café 2 con 20"* o *"Mercadona 18 con 50"*.
- **Botón de Acción (iPhone 15 Pro / 16+):** **Ajustes → Botón de Acción → Atajo → `Gasto rápido Kairos`**.

### Paso 5 — Formato de texto libre soportado
El parser determinista de Kairos extrae comercio, importe, moneda y categoría automáticamente:
- `"Mercadona 23,40"` → `Mercadona`, `23.40 EUR`, categoría `Supermercado`
- `"2.50€ café"` → `café`, `2.50 EUR`, categoría `Café`
- `"Uber 11,20 transporte"` → `Uber`, `11.20 EUR`, categoría `Transporte`
- `"Farmacia 9,80"` → `Farmacia`, `9.80 EUR`, categoría `Salud`

---

## Notas de red y seguridad
- Si usas **Cloudflare Tunnel**, el endpoint `/api/expenses/quick` funciona en 4G/5G desde cualquier comercio sin activar Tailscale, mientras `/api/control/*` y `/api/mcp/*` permanecen bloqueados desde Internet público.
- Si sospechas que el token se filtró, revócalo al instante en **Ajustes → Tokens de API** sin afectar a tu sesión ni al resto de tokens (`feed`, `mcp`, `wol`).
