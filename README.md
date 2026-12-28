# Recordatorios, Suscripciones y Control Personal (Homelab)

Hub web/móvil self-hosted en el homelab (detrás de Caddy) que unifica en un único proyecto modular:

1. **Recordatorios y texto único:** feed activo consumible desde el notch de **Mado**, **Arch Linux**, **Wallpaper Engine** y móvil (continuación del item 2 de `rym`).
2. **Suscripciones y pagos mensuales:** calendario visual en espiral con logos por fecha, total mensual en EUR, próximos cobros, recordatorios automáticos y alta inicial asistida desde Gmail/Outlook (con revisión manual).
3. **Consultas IA integradas (0 € en API):** chat en la web app con cliente genérico OpenAI-compatible y fallback automático (`429`/error), sin saturar la RTX 3050 de 4 GB.
4. **Módulo de Control PC / Homelab (solo `admin`, inspirado en `TimBlazic/PluggedIn`):** Wake-on-LAN (WoL) lanzado desde el homelab hacia la LAN, estado vivo y controles rápidos del PC principal y del servidor.
5. **Integración con Orca vía MCP:** servidor MCP fino con token ligado exclusivamente al `user_id` del dueño para un bot nuevo en Orca.
6. **App móvil iOS nativa sin Mac (objetivo principal en iPhone):** cliente nativo (**Expo/React Native** o SwiftUI) compilado en la nube (**GitHub Actions `macos-latest`** / **Expo EAS Build**) e instalado con **SideStore** (0 €, sin Mac), más interfaz web en navegador para PC y para la otra persona.

## Documentación

- [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md): plan maestro completo (decisiones cerradas, roles multiusuario, módulos, modelo de datos, API REST, IA a 0 €, MCP, estrategia iPhone sin Mac y hoja de ruta en 4 fases).

## Estado

- **Fase 0 — Plan maestro cerrado y documentado en repo + Cerebro.** Desarrollo en pausa a la espera de luz verde del dueño.
