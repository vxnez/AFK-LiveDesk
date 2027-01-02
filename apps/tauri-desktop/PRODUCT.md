# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Streamers que transmiten en TikTok LIVE y operadores que reúnen chat y actividad de TikTok, Twitch, Kick y YouTube en un solo panel mientras están al aire. Usan la app en Windows para monitorear la sesión, atender alertas y reglas, controlar multimedia y sonido, revisar OBS y gestionar actualizaciones sin salir del escritorio.

## Product Purpose

AFK Live Desk es una app de escritorio para Windows (shell Tauri v2 + WebView2) y un servidor local de eventos en tiempo real: inicia el servidor como sidecar en `127.0.0.1:8090`, muestra el panel Multichat, administra puntos, rankings, reglas, alertas, TTS local en es-MX y sonido, y alimenta overlays de OBS con URLs locales fijas. El éxito es mantener el directo funcionando con una sola ventana, bandeja del sistema, atajos globales y overlays estables.

## Positioning

Conector propio de TikTok LIVE de solo lectura, sin servicios de firma de terceros, sin login de TikTok y sin navegador headless; app y servidor viven juntos como instalador Windows autónomo y comparten el mismo panel neutro y los mismos overlays de vidrio para OBS.

## Operating Context

- Windows 10/11 de 64 bits; la app instalada incluye el servidor sidecar y el motor nativo opcional.
- App de escritorio en `127.0.0.1:8090` (configurable con `AFKLIVEDESK_DESKTOP_PORT`); el servidor CLI usa `127.0.0.1:8080` por defecto.
- OBS Studio 28+ publica por RTMP en los relays locales (`19350` horizontal, `19351` vertical) y consume overlays HTML por Browser Source.
- Datos de la app en `%APPDATA%\app.afklivedesk.desktop`; los datos del servidor CLI viven en `~/.afklivedesk`.
- Modo demo con `username=demo` o `?demo=1` para probar panel y overlays sin un directo real.
- Vista previa de OBS, HUD flotante y ventana oculta de audio conviven con la ventana principal.

## Capabilities and Constraints

- Panel Multichat con vistas `#inicio`, `#chat`, `#alertas`, `#golive`, `#hud`, `#obs`, `#media`, `#stats`, `#config` y `#updates`.
- Inicio reúne el estado de TikTok, Twitch, Kick, YouTube y OBS, contadores de sesión y actividad reciente.
- Alertas y eventos concentra la cola de lectura, reglas unificadas y soundboard; Probar simula un evento local y reproduce la demo de la regla.
- El compositor solo permite enviar mensajes a Twitch; TikTok es de solo lectura.
- OBS Studio muestra la vista previa del overlay seleccionado, su URL y opciones; también hay control de escenas por WebSocket v5.
- Configuración tiene cuatro secciones: Cuentas, Interfaz (tema y chat), Audio y Datos (almacenamiento y respaldos). Actualizaciones tiene su propia entrada.
- Actualizador integrado con canales `canary` y `stable`, verificación SHA-256 cuando GitHub la publica e instalación silenciosa desde la app.
- HUD flotante transparente con eventos enviados directamente a la ventana `hud-overlay`.
- Atajos globales de soundboard registrados por el shell sin requerir foco de ventana.
- Reglas de UI obligatorias del repositorio (`.opencode/skills/unslop-ui/SKILL.md`): copy plano en es-MX, sin barras laterales de color decorativas, badges solo para excepciones, cero layout shift, un solo patrón de carga skeleton, modales no anidados y `prefers-reduced-motion`.
- Implementación: Tauri v2 (Rust + WebView2); el frontend del panel y los overlays son HTML/CSS/JS estáticos sin paso de compilación, servidos desde `examples/overlays` y empaquetados dentro del sidecar.
- `apps/tauri-desktop` es el target principal de Impeccable; `examples/overlays` queda como referencia secundaria para alinear el panel y los overlays de OBS.
- No se modifican rutas, WebSocket ni lógica de backend durante este init.
- Directorios protegidos que no deben alterarse: `packages/server/vendor`, `apps/tauri-desktop/src-tauri/resources`, `.git/lfs/objects` y `graphify-out`.

## Brand Commitments

- Nombre: **AFK Live Desk**; interfaz y copy en español es-MX claro y directo, sin lenguaje de marketing.
- Paleta heredada: pizarra monocroma con un solo acento cian pizarra; el tema por defecto es Oscuro (Nocturno) y la variante clara deriva de la misma jerarquía. Verde, ámbar y rojo son estados semánticos, no decoración.
- Tipografía: Rubik variable (OFL 1.1, incluida localmente) en el panel, los overlays, el HUD y el arranque. En el panel: texto base de 13 px, mínimo de 12 px, pesos 400–600 y cifras tabulares; en overlays predominan 500–700. Monoespaciada del sistema solo para código, rutas y URL.
- Overlays de OBS: estética neutra de vidrio de bajo brillo, pensada para leerse sobre cualquier fondo de stream, con tokens paramétricos `--ov-*` y zonas seguras 16:9 / 9:16.
- El panel usa tarjetas de vidrio sobre un lienzo oscuro con un acento cian; los acentos por plataforma se muestran como etiquetas neutras, no como colores de marca.

## Evidence on Hand

- Capturas reales del panel en `docs/images/` (`inicio.png`, `sidebar-closed.png`, `alertas.png`, `obs.png`, `configuracion.png`).
- Documentación de usuario: `README.md`, `docs/user/desktop.md`, `docs/user/multichat.md`, `docs/user/overlays.md`.
- Tokens y primitivas reales: `examples/overlays/app/app.css` y `examples/overlays/app/multichat.css`.
- Sistema visual de overlays: `examples/overlays/overlays/overlays-theme.css` y páginas `examples/overlays/overlays/*.html`.
- Pantalla de arranque/carga del shell: `apps/tauri-desktop/web/index.html` con fuentes locales en `apps/tauri-desktop/web/fonts/`.
- Grafo del repositorio en `graphify-out/graph.json` y `graphify-out/GRAPH_REPORT.md`.
- No hay testimonios, estudios de caso, prensa ni métricas de negocio inventadas; no fabricarlos.

## Product Principles

1. **El directo no se detiene.** Cerrar la ventana oculta a la bandeja; el sidecar, los atajos y los overlays siguen vivos.
2. **Lectura, no escritura sobre TikTok.** El conector observa y nunca envía mensajes; solo Twitch autorizado permite escritura de chat.
3. **Una sola fuente de verdad visual.** Los tokens viven en `app.css` y `overlays-theme.css`; el panel y los overlays comparten lenguaje sin duplicar temas.
4. **Claridad operativa sobre decoración.** Cada elemento ayuda a decidir o actuar; el ruido, los badges normales y las notas repetidas se eliminan.
5. **Local y portable.** Sin cuentas de terceros, sin firma externa y sin dependencias de nube para operar el panel o los overlays.

## Accessibility & Inclusion

- No hay un estándar formal declarado; el repositorio exige foco visible, navegación por teclado, etiquetas accesibles, contraste suficiente, `prefers-reduced-motion` y `prefers-reduced-transparency`.
- Las animaciones e indicadores de carga respetan `prefers-reduced-motion: reduce`.
- Las cifras usan `tabular-nums` para evitar saltos de ancho; imágenes e iframes reservan dimensiones para evitar layout shift.
- Copy en es-MX claro; los textos que las pruebas exigen se conservan literalmente.
