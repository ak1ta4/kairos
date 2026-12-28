# Recordatorios y Suscripciones (Homelab)

Proyecto self-hosted para unificar **recordatorios/notas** y **seguimiento de suscripciones y pagos mensuales** en el homelab, con:

- **Texto único / feed activo** visible en el notch de **Mado**, **Arch Linux**, **Wallpaper Engine** y futura **app Android** (continuación de la idea seguida en `rym`).
- **Calendario visual de suscripciones** (vista en espiral con logo por fecha, total mensual en EUR y próximos cargos).
- **Alta inicial asistida** mediante escaneo de recibos/facturas del último año en **Gmail/Outlook** (con revisión manual antes de guardar) y/o conexión bancaria europea.
- **Integración con IA y agentes** mediante **API REST única + servidor MCP fino** (compatible con **Orca**, **OpenBot**, etc.) y consultas IA integradas en la web app (Tintero local o proveedor externo).
- **Evaluación de Whisper Money** (`whisper-money/whisper-money`) como capa financiera/bancaria (Enable Banking PSD2 + E2EE + MCP nativo) o alternativa ligera **BankMCP**.

## Documentación inicial

- [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md): diseño propuesto, opciones (híbrida con Whisper Money vs minimalista), modelo de datos, flujo de bots/MCP y fases de desarrollo.

## Estado

- **Fase 0 — Diseño y definición:** pendiente de afinar arquitectura, nombre definitivo y stack antes de empezar a implementar.
