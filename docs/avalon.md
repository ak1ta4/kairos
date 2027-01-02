# Identidad visual de Avalon

La marca de **Avalon** está inspirada en la Torre de Avalon de Fate/Grand Order (F/GO), traducida a una silueta geométrica sobria: una aguja central con arco en negativo flanqueada por dos contrafuertes simétricos. El vector maestro vive en `apps/web/public/avalon-mark.svg`, compartido por `AvalonMark` en móvil y web.

Para respetar la estética existente que el usuario prefiere, **se conserva intacta la paleta original** (grafito cálido y naranja Gruvbox) así como el orden y estructura de pantallas y pestañas:

| Uso | Claro | Oscuro |
| --- | --- | --- |
| Fondo principal | `#F5F5F7` | `#26262B` |
| Fondo de icono / arranque | `#141418` | `#141418` |
| Acento principal | `#D65D0E` | `#FE8019` |
| Aguja del emblema | `#F5F5F7` | `#F5F5F7` |
| Contrafuertes del emblema | `#FE8019` | `#FE8019` |

Assets generados (misma paleta grafito + naranja):

- `apps/mobile/assets/icon.png` — 1024×1024 PNG opaco (RGB sin canal alfa), fondo `#141418` hasta el borde y margen de seguridad para la máscara squircle de iOS.
- `apps/mobile/assets/splash-icon.png` — 1024×1024 PNG opaco sobre `#141418` (coherente con `splash.backgroundColor` en `app.json`), emblema centrado al ~38 %.
- `apps/web/public/apple-touch-icon.png` — 180×180 PNG opaco sobre `#141418`.
- `apps/web/public/avalon-mark.svg` — favicon vectorial y marca de interfaz.

Identificadores internos (`bundleIdentifier: com.akit4.kairos`, `group.com.akit4.kairos`, esquema `kairos://`, claves de almacenamiento, `@kairos/shared`, API y targets de WidgetKit) se mantienen sin cambios para preservar sesiones, datos y compatibilidad con instalaciones existentes vía iLoader/SideStore.

En recordatorios:

- Se eliminó el apartado editable de «Nota rápida» / «Nota fija» en móvil y web (sin tocar `/api/note` en el servidor).
- La fecha empieza siempre vacía y solo se muestra un botón de fecha (`Fecha` o fecha corta elegida), con botón discreto `×` para quitarla y sin mostrar «Sin fecha».
- En modo Manual, los recordatorios se reordenan arrastrando uno sobre otro en móvil (`DraggableReminder`, con pulsación prolongada o arrastre directo en modo Reordenar y acciones de accesibilidad para VoiceOver) y en web (Pointer Events sobre la fila o asa táctil/teclado `↑`/`↓`), conservando grupos pendientes/hechos y posiciones ocultas por filtro.
