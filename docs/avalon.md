# Identidad visual y UX de Avalon

La marca de **Avalon** está inspirada en la **Torre de Avalon** de Fate/Grand Order (F/GO). El repositorio oficial es [`ak1ta4/Avalon`](https://github.com/ak1ta4/Avalon).

## Icono, splash y emblema (`1.0.11`–`1.0.12`)

- **App móvil (`apps/mobile/assets/avalon.svg`):** torre frontal flotante sin aro a **escala original `1:1`** desplazada verticalmente con `translate(0 2.5)` (`17,5 px` en `viewBox 512`, **`35 px` simétricos arriba y abajo en `1024×1024`**) sobre cielo nocturno (`#050914` → `#0B1730` → `#172A4D`), halo lunar sutil, estrellas y nubes frías azuladas.
- **`apps/mobile/assets/icon.png`** — `1024×1024` PNG opaco RGB (`color_type=2`, sin canal alfa).
- **`apps/mobile/assets/splash-icon.png`** — `1024×1024` PNG opaco RGB con viñeta hacia `#050914` (`splash.backgroundColor` en `apps/mobile/app.json`).
- **Logo del repositorio (`assets/avalon-logo.svg` y `assets/avalon-logo.png`):** versión redondeada (`rx="112"`) para el `README.md` y copia `512×512` RGB.
- **Activos web (`apps/web/public/avalon-mark.svg`, `apple-touch-icon.png`):** conservados intactos.

## 4 temas persistidos en móvil (claro y oscuro)

Gestionados en `apps/mobile/src/theme.ts` y seleccionables desde **Ajustes → Apariencia** (`SettingsScreen.tsx`), con persistencia local y `topFade` dinámico en `App.tsx`:

| Tema | Fondo oscuro | Fondo claro | Acento oscuro | Acento claro |
| --- | --- | --- | --- | --- |
| **Clásico** *(por defecto)* | `#26262B` → `#0E0E11` | `#F5F5F7` → `#EFEFF2` | `#FE8019` | `#D65D0E` |
| **Avalon** *(oscuro refinado en `1.0.12`)* | `#0D1320` → `#05080F` | `#F5F2EB` → `#E7E2D6` | `#D9B266` | `#8B6520` |
| **Niebla** | `#172929` → `#0F1A1A` | `#F2F6F5` → `#E5EEEC` | `#64CFC0` | `#0E7A6E` |
| **Brasa** | `#281E24` → `#1A1317` | `#F9F5F2` → `#EFE7E1` | `#EC8A6B` | `#B54C2E` |

### Contraste medido en `Avalon` (`1.0.12`)
- **Oscuro:** texto/superficie **`15,57:1`**, secundario/superficie **`7,40:1`**, acento/superficie **`8,88:1`**, texto botón/acento **`9,53:1`**.
- **Claro:** texto/superficie **`18,07:1`**, texto botón/acento **`5,28:1`**.

El fondo (`LiquidBackdrop.tsx`) combina un `LinearGradient` diagonal con **3 halos `RadialGradient` SVG** (`dawn` arriba-izquierda, `midBloom` ambiental en zona media y `haze` inferior-derecha) más una viñeta oscura sutil en modo oscuro para dar profundidad a las tarjetas translúcidas.

## Flujos clave de interfaz (`1.0.12`)

- **Avisos (`RemindersScreen.tsx`, `DraggableReminder.tsx`):**
  - Sin apartado editable de «Nota rápida» / «Nota fija» (`/api/note` sigue activo en el servidor).
  - Botón único **`Fecha`** colocado a la derecha de los chips `Alta` / `Media` / `Baja` (vacío por defecto, sin «Sin fecha», calendario desplegable a ancho completo debajo).
  - Sin botones de `Reordenar`, lápiz ni papelera en la fila cerrada: mantener pulsado arrastra la fila con **`ReminderDropIndicator`** como overlay superior (`zIndex: 40`, coordenadas sincronizadas vía `ysRef`/`heightsRef` y `wasVisible` para aparecer sin saltos desde arriba). Tocar el texto abre el panel para editar o eliminar.
- **Widgets de bloqueo (`KairosAccessory.swift`, `KairosWidgets.swift`, `ReminderActions.swift`, `KairosSnapshot.swift`):**
  - Círculos de `14 pt` con `.invalidatableContent()`. Al completar se muestra **`checkmark.circle.fill`**, título tachado y etiqueta **`Hecho`** durante **`2,2 s`**, y una segunda entrada de `Timeline` retira la fila y promueve el suplente (máx. 2 filas visibles).
  - La sesión en Keychain se almacena con `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` en nuevas escrituras (`api.ts`).
- **Rendimiento y Temperaturas (`ControlScreen.tsx`):**
  - Hoja **Ver detalle** rediseñada con tira de 3 KPIs (`RAM`, `CPU`, `GPU`), tarjeta agrupada de `MEMORIA`, columnas `CARGA CPU` (`1/5/15 min`), `SENSORES TÉRMICOS` con nombres legibles + barra segmentada + pastilla `°C`, y tarjeta dedicada de `TARJETA GRÁFICA` (modelo, temperatura y VRAM).
- **Archivos y vídeo universal (`FilesModal.tsx`, `apps/api/src/routes/files.ts`):**
  - Cabecera con `useSafeAreaInsets` y `sheetGrabber`, pastillas **`Todo` · `Fotos` · `Vídeos`** con contadores en tiempo real.
  - MP4/M4V/MOV nativos por Range `206`; `.mkv` (incluido AC3/DTS/Opus y H.264 10-bit Hi10p) y formatos no nativos mediante **fMP4 HLS nativo de Apple** (`index.m3u8` + `init.mp4` + `seg_XXXXX.m4s`) y tickets CSPRNG temporales bloqueados en entrada pública (`403`).

## Compatibilidad interna

Se mantienen sin cambios los identificadores técnicos heredados (`com.akit4.kairos`, `group.com.akit4.kairos`, `kairos://`, `@kairos/*`, `apps/api`, `kairos.service`, `/srv/datos/kairos`, `X-Kairos-Public`, `KairosWidgets`, `CompleteReminderIntent` y claves `kairos_url`/`kairos_token` de Mado) para preservar sesiones, datos y compatibilidad con iLoader/SideStore.
