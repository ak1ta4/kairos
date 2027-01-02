# Avalon iOS (Expo + WidgetKit + SideStore / iLoader, 0 € sin Mac)

Cliente nativo iOS para **Avalon** (antes Kairos) construido con Expo SDK 58 (React Native + TypeScript + Reanimated) y extensión nativa WidgetKit en Swift. Se compila en la nube con GitHub Actions (`macos-latest`) y se instala en iPhone mediante **SideStore / iLoader** sin necesidad de Mac ni cuenta de desarrollador de pago.

## Novedades en `1.0.10`

- **Avisos simplificados:** eliminados el botón `Reordenar`, el lápiz y la papelera de la fila cerrada. Mantén pulsada una fila en modo `Manual` para arrastrarla arriba/abajo (`PUT /api/reminders/reorder`) y toca el texto para editar, elegir/quitar fecha (botón único vacío por defecto, sin «Sin fecha») o eliminar.
- **4 temas persistidos en claro y oscuro:** `Clásico` (por defecto, grafito + naranja), `Avalon` (azul noche/marfil + champán), `Niebla` (verde-pizarra + aguamarina) y `Brasa` (grafito-ciruela + cobre), con fondos radiales atmosféricos y degradado superior dinámico.
- **Homelab y Pagos:** saludo `BIENVENIDO A Avalon` (sin `IA UP`, URL ni hora UTC), `Rendimiento & Temperaturas` y `Copias & Discos` rediseñados, y entradas escalonadas suaves en `Pagos`.
- **Icono y splash:** nueva ilustración frontal de la **Torre de Avalon** sin aro (`1024×1024` RGB opaco).
- **Widgets (`Avalon Widgets`):** halos atmosféricos y estados semánticos en pantalla de inicio; círculos de `14 pt` en pantalla de bloqueo con actualización optimista inmediata (`beginBackgroundTask` + rollback), `CompleteReminderIntent` con autenticación local y enlace `kairos://avisos`.

## Compatibilidad e identificadores internos

Se conservan `bundleIdentifier: com.akit4.kairos`, `group.com.akit4.kairos`, el esquema `kairos://` y las claves de SecureStore para que las instalaciones con iLoader actualicen encima de versiones anteriores sin perder sesión ni datos.

## Sesión y seguridad

La sesión exige HTTPS en producción y se guarda en SecureStore ligada al servidor. La caché personal vive en memoria. WidgetKit nunca guarda tokens ni URLs del servidor: usa únicamente el snapshot bajo protección completa y un resumen mínimo con HMAC local por `(id, revision)`. Si cambias de versión de runtime Expo (`EXUpdatesRuntimeVersion`, p. ej. `1.0.10`), instala el nuevo IPA.

## Compilar el `.ipa` sin Mac

1. En GitHub ([`ak1ta4/Avalon`](https://github.com/ak1ta4/Avalon)), abre **Actions → Build Kairos iOS IPA (SideStore)** y pulsa **Run workflow** sobre `feat/cifrado-db-sqlcipher` (o crea un tag `v*`).
   - El workflow detecta dinámicamente el `.xcworkspace`, el scheme y el `.app` generados por Expo (`Avalon.xcworkspace` / `Avalon.app`).
2. Cuando termine el job `build-ipa`, descarga el artifact **`Kairos-sidestore-ipa`** (contiene `Kairos-sidestore.ipa`).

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
