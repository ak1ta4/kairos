# Kairos iOS (Expo + SideStore, 0 € sin Mac)

Cliente nativo iOS para **Kairos** construido con Expo (React Native + TypeScript), compilado en la nube con GitHub Actions (`macos-latest`) e instalado en iPhone mediante **SideStore** sin necesidad de Mac ni cuenta de desarrollador de pago.

## Sesión en 1.0.1

Instalar el nuevo IPA y volver a iniciar sesión. El runtime de Expo cambia a 1.0.1 para separar las actualizaciones de 1.0.0. La versión nueva descarta los tokens antiguos, exige HTTPS en producción y guarda la sesión en SecureStore vinculada al servidor. Si el dispositivo rechaza Keychain, al cerrar el proceso hay que iniciar sesión de nuevo. La caché personal se conserva en memoria. Las notificaciones locales y los archivos que el usuario guarda o comparte siguen bajo control de iOS.

## Compilar el `.ipa` sin Mac

1. En GitHub, abre la pestaña **Actions → Build Kairos iOS IPA (SideStore)** y pulsa **Run workflow** (o crea un tag `v*`, por ejemplo `v1.0.0`).
2. Cuando termine el job `build-ipa`, descarga el artifact **`Kairos-sidestore-ipa`**, que contiene **`Kairos-sidestore.ipa`**.

## Instalar en iPhone con SideStore

1. Instala **SideStore** en tu iPhone una sola vez (requiere PC Linux/Windows únicamente para el emparejamiento inicial).
2. Descarga `Kairos-sidestore.ipa` en la app **Archivos** del iPhone.
3. Activa el VPN de **WireGuard / StosVPN** de SideStore, abre **SideStore → My Apps → `+`** y selecciona `Kairos-sidestore.ipa`.
4. Inicia sesión en Kairos con la URL de tu homelab (Tailscale o Caddy HTTPS) y tus credenciales.

## Auto-refresco (< 7 días)

Con un Apple ID gratuito las apps firmadas caducan cada 7 días:

1. Crea una automatización en la app **Atajos (Shortcuts)** de iOS (ej. cada día a las 03:00 cuando el iPhone esté cargando y en Wi-Fi):
   - Activar VPN de SideStore (WireGuard / StosVPN).
   - Ejecutar la acción **Refresh All Apps** de SideStore.
2. Las notificaciones de cobros próximos usan **notificaciones locales** (`expo-notifications`), por lo que funcionan a 0 € sin APNs.

## Desarrollo local

```bash
cd apps/mobile
npm install
npx tsc --noEmit
npm start
```
