# Identidad visual de Avalon

La marca de **Avalon** (antes Kairos) está inspirada en la **Torre de Avalon** de Fate/Grand Order (F/GO). El repositorio vive en [`ak1ta4/Avalon`](https://github.com/ak1ta4/Avalon).

## Icono y emblema (`1.0.10`)

En la versión `1.0.10`, el emblema se redibujó como una **torre frontal flotante sin aro** (`apps/mobile/assets/avalon.svg`, reutilizada por `apps/mobile/src/components/AvalonMark.tsx`), con fuste largo acanalado, balcones laterales almenados, corona de pétalos de cristal, cristal flotante envuelto en espiral violeta y nubes cálidas sobre cielo azul.

- `apps/mobile/assets/icon.png` — `1024×1024` PNG opaco RGB (`color_type=2`, sin canal alfa).
- `apps/mobile/assets/splash-icon.png` — `1024×1024` PNG opaco RGB con viñeta hacia `#11141C` (`splash.backgroundColor` en `apps/mobile/app.json`).
- `apps/web/public/avalon-mark.svg` y `apps/web/public/apple-touch-icon.png` — activos previos de web conservados sin rediseño web en `1.0.10`.

## 4 temas persistidos en móvil (claro y oscuro)

Gestionados en `apps/mobile/src/theme.ts` y seleccionables desde **Ajustes → Apariencia** (`SettingsScreen.tsx`), con persistencia local y `topFade` dinámico en `App.tsx`:

| Tema | Fondo oscuro | Fondo claro | Acento oscuro | Acento claro |
| --- | --- | --- | --- | --- |
| **Clásico** (por defecto) | `#26262B` → `#0E0E11` | `#F5F5F7` → `#EFEFF2` | `#FE8019` | `#D65D0E` |
| **Avalon** | `#172236` → `#0E1522` | `#F6F4EE` → `#ECE8DC` | `#E5BD72` | `#9A7228` |
| **Niebla** | `#172929` → `#0F1A1A` | `#F2F6F5` → `#E5EEEC` | `#64CFC0` | `#0E7A6E` |
| **Brasa** | `#281E24` → `#1A1317` | `#F9F5F2` → `#EFE7E1` | `#EC8A6B` | `#B54C2E` |

El fondo (`LiquidBackdrop.tsx`) combina `LinearGradient` con dos velos `RadialGradient` SVG sutiles para dar profundidad sin recurrir al negro/gris plano.

## Compatibilidad interna

Se mantienen sin cambios los identificadores técnicos (`bundleIdentifier: com.akit4.kairos`, `group.com.akit4.kairos`, esquema `kairos://`, claves de almacenamiento, `@kairos/shared`, `apps/api`, `kairos.service`, `KairosWidgets`, `CompleteReminderIntent` y las claves `kairos_url`/`kairos_token` de Mado) para preservar sesiones, datos y compatibilidad con iLoader/SideStore.

## Flujo de Avisos (`1.0.10`)

- Sin apartado editable de «Nota rápida» / «Nota fija» en móvil ni web (`/api/note` sigue intacto en el servidor).
- La fecha de creación es siempre vacía (`null`), con un único botón `Fecha` (o la fecha corta elegida) y `×` discreto para quitarla, sin mostrar «Sin fecha».
- Sin botón `Reordenar`, lápiz ni papelera en la fila cerrada: en móvil **mantienes pulsada** la fila para arrastrarla arriba/abajo (`DraggableReminder.tsx`, eventos táctiles directos + Reanimated, con acciones de accesibilidad para VoiceOver) y **tocas el texto** para editar o eliminar dentro del panel. En web (`RemindersView.tsx`), clic en el texto para editar/eliminar y arrastre con Pointer Events + flechas de teclado.
- En el widget de pantalla de bloqueo (`KairosAccessory.swift`), los círculos miden `14 pt` en `22×22` y la acción aplica actualización optimista inmediata con `beginBackgroundTask` y rollback si falla la red (`ReminderActions.swift`).
