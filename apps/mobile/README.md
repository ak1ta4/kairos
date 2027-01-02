# Avalon iOS (Expo + WidgetKit + SideStore / iLoader, 0 € sin Mac)

Cliente nativo iOS para **Avalon** construido con Expo SDK 58 (React Native + TypeScript + Reanimated) y extensión nativa WidgetKit en Swift. Se compila en la nube con GitHub Actions (`macos-latest`) y se instala en iPhone mediante **SideStore / iLoader** sin necesidad de Mac ni cuenta de desarrollador de pago.

## Novedades (`1.0.10` → `1.0.12`)

- **Pantalla de bloqueo (`1.0.12`):** al pulsar el círculo (`14 pt`) se muestra **`checkmark.circle.fill`**, título tachado y **`Hecho`** con `.invalidatableContent()`, se retira tras **`2,2 s`** mediante una segunda entrada de `Timeline` promoviendo el siguiente aviso, y la sesión se guarda con `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`. Enlace directo `kairos://avisos`.
- **Vídeos universales y filtros en Archivos (`1.0.11`–`1.0.12`):** streaming directo Range `206` para MP4/M4V/MOV nativos y **fMP4 HLS nativo de Apple** (`index.m3u8` + `init.mp4` + `seg_XXXXX.m4s`) para `.mkv` (incluido AC3/DTS/Opus y H.264 10-bit), `.avi`, `.webm` y más, mediante tickets opacos temporales sin exponer tokens en URL. Incluye pastillas **`Todo` · `Fotos` · `Vídeos`** y cabecera con márgenes corregidos (`useSafeAreaInsets` + `sheetGrabber`).
- **Avisos simplificados (`1.0.10`–`1.0.12`):** sin «Nota rápida», sin botones de editar/borrar/reordenar en la fila cerrada. Botón único **`Fecha`** a la derecha de los chips de prioridad (vacío por defecto), arrastre por pulsación larga con indicador superior de inserción (`ReminderDropIndicator` sincronizado con `ysRef`/`heightsRef`) y edición/borrado al tocar el texto.
- **Identidad y diseño (`1.0.10`–`1.0.12`):** icono y splash nocturno con la **Torre de Avalon a escala original `1:1` centrada** (`35 px` en `1024×1024`, `#050914`), 4 temas persistidos (`Clásico`, **`Avalon` más oscuro zafiro-obsidiana `#0D1320 → #05080F` + champán `#D9B266`**, `Niebla` y `Brasa`), fondo atmosférico de 3 capas con viñeta, **Ver detalle** de Rendimiento y Temperaturas rediseñado y animaciones escalonadas en `Pagos`.

## Compatibilidad interna

Se conservan `bundleIdentifier: com.akit4.kairos`, `group.com.akit4.kairos`, el esquema `kairos://` y el target interno `KairosWidgets.appex` (visible como **Avalon Widgets**) para que las actualizaciones con iLoader mantengan sesión, datos y widgets sin romper nada.

## Sesión y seguridad

La sesión exige HTTPS en producción y se guarda en SecureStore ligada al servidor (`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`). La caché personal vive en memoria. WidgetKit nunca guarda tokens ni URLs del servidor: usa únicamente el snapshot bajo protección completa y un resumen mínimo con HMAC local por `(id, revision)`. Si cambias de `EXUpdatesRuntimeVersion` (p. ej. `1.0.12`), instala el nuevo IPA.

## Compilar el `.ipa` sin Mac

1. En GitHub ([`ak1ta4/Avalon`](https://github.com/ak1ta4/Avalon)), abre **Actions → Build Avalon iOS IPA (SideStore)** y pulsa **Run workflow** sobre `feat/cifrado-db-sqlcipher` (o crea un tag `v*`).
   - El workflow detecta dinámicamente el `.xcworkspace`, el scheme y el `.app` generados por Expo (`Avalon.xcworkspace` / `Avalon.app`).
2. Cuando termine el job `build-ipa`, descarga el artifact **`Avalon-sidestore-ipa`** (contiene `Avalon-sidestore.ipa`).

## Instalar en iPhone con iLoader / SideStore

1. Instala el `.ipa` con **iLoader** (o SideStore con VPN WireGuard / StosVPN activa).
2. Abre **Avalon** y pulsa **Ajustes → Actualizar widgets** para regenerar el snapshot y el resumen de pantalla de bloqueo.
3. Si usas Apple ID gratuito, mantén el auto-refresco semanal (< 7 días) con Atajos + SideStore.

## Desarrollo local

```bash
cd apps/mobile
npm install
npm run typecheck
node --test tests/*.test.mjs
npm start
```
