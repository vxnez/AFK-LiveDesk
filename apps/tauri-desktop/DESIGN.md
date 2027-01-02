---
name: AFK Live Desk Desktop
description: Consola de escritorio monocroma en pizarra con un acento cian y overlays de vidrio neutro para OBS.
colors:
  canvas: "#0f1216"
  workspace: "#14191f"
  surface: "#1a2028"
  surface-raised: "#222a34"
  surface-overlay: "#28313d"
  surface-sunken: "#12171d"
  surface-field: "#11161c"
  border: "#2b3542"
  border-strong: "#6b7a8d"
  text: "#eef2f7"
  text-muted: "#a9b5c4"
  text-faint: "#8f9caf"
  accent: "#85ced1"
  accent-strong: "#a5dde0"
  accent-soft: "rgba(133, 206, 209, 0.14)"
  on-accent: "#082629"
  status-success: "#7bd3a0"
  status-warning: "#e6c06a"
  status-danger: "#ff9a9a"
  glass-surface: "rgba(26, 32, 40, 0.86)"
  glass-surface-strong: "rgba(30, 37, 46, 0.96)"
  glass-border: "rgba(255, 255, 255, 0.09)"
  overlay-surface: "#121216"
  overlay-text: "#f2f4f7"
  overlay-muted: "#abb2bd"
  overlay-accent: "#334155"
typography:
  display:
    fontFamily: 'Rubik, system-ui, "Segoe UI", Roboto, Arial, sans-serif'
    fontSize: "24px"
    fontWeight: 600
    lineHeight: "1.25"
    letterSpacing: "-0.01em"
  title:
    fontFamily: 'Rubik, system-ui, "Segoe UI", Roboto, Arial, sans-serif'
    fontSize: "20px"
    fontWeight: 600
    lineHeight: "1.25"
    letterSpacing: "-0.01em"
  card:
    fontFamily: 'Rubik, system-ui, "Segoe UI", Roboto, Arial, sans-serif'
    fontSize: "16px"
    fontWeight: 600
    lineHeight: "1.25"
    letterSpacing: "-0.01em"
  chat:
    fontFamily: 'Rubik, system-ui, "Segoe UI", Roboto, Arial, sans-serif'
    fontSize: "14px"
    fontWeight: 400
    lineHeight: "1.5"
  body:
    fontFamily: 'Rubik, system-ui, "Segoe UI", Roboto, Arial, sans-serif'
    fontSize: "13px"
    fontWeight: 400
    lineHeight: "1.5"
  label:
    fontFamily: 'Rubik, system-ui, "Segoe UI", Roboto, Arial, sans-serif'
    fontSize: "13px"
    fontWeight: 500
    lineHeight: "1.375"
  caption:
    fontFamily: 'Rubik, system-ui, "Segoe UI", Roboto, Arial, sans-serif'
    fontSize: "12px"
    fontWeight: 500
    lineHeight: "1.375"
  mono:
    fontFamily: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace'
    fontSize: "0.92em"
    fontWeight: 400
    lineHeight: "1.5"
  kpi:
    fontFamily: 'Rubik, system-ui, "Segoe UI", Roboto, Arial, sans-serif'
    fontSize: "30px"
    fontWeight: 600
    lineHeight: "1"
rounded:
  xs: "8px"
  sm: "10px"
  md: "12px"
  lg: "16px"
  pill: "999px"
spacing:
  space-1: "4px"
  space-2: "8px"
  space-3: "12px"
  space-4: "16px"
  space-5: "20px"
  space-6: "24px"
  space-8: "32px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.sm}"
    height: "36px"
    padding: "0 14px"
    typography: "{typography.label}"
  button-primary-hover:
    backgroundColor: "{colors.accent-strong}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.sm}"
    height: "36px"
    padding: "0 14px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
    height: "36px"
    padding: "0 14px"
  input:
    backgroundColor: "{colors.surface-field}"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
    height: "32px"
    padding: "0 10px"
  card:
    backgroundColor: "{colors.glass-surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
    padding: "16px 18px"
  chip:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.text}"
    rounded: "{rounded.pill}"
    height: "28px"
    padding: "4px 9px"
---

# Design System: AFK Live Desk Desktop

## Overview

**Creative North Star: "La Consola Nocturna"**

La consola se comporta como una mesa de control de estudio: superficies de vidrio discretas sobre un lienzo pizarra oscuro, un único acento cian pizarra que marca acción y foco, y tipografía Rubik con cifras tabulares y monoespaciada del sistema para código y rutas. El visitante está operando un directo, no leyendo una landing: la jerarquía se apoya en superficies, espaciado y foco, nunca en decoración.

El panel Multichat vive en un WebView2 dentro de Tauri v2 y comparte tokens con los overlays de OBS (`examples/overlays/app/app.css` como fuente de verdad del panel y `examples/overlays/overlays/overlays-theme.css` como referencia secundaria). El tema Oscuro (Nocturno) es el predeterminado; Claro, Papel, Medianoche, Bosque, Brasa y Contraste derivan de la misma estructura semántica. Los overlays mantienen deliberadamente su propio vidrio neutro fijo para leerse sobre cualquier fondo de transmisión, con zonas seguras 16:9 y 9:16.

El tono visual rechaza el dashboard de tarjetas de colores y el marketing: sin barras laterales de color, sin badges para estados normales, sin modas decorativas. La identidad de plataforma se comunica con etiqueta neutra, y el color semántico (verde, ámbar, rojo) se reserva para estado real.

**Key Characteristics:**

- Lienzo pizarra oscuro con superficies de vidrio y un solo acento cian pizarra.
- Rubik para UI, display y cifras KPI; monoespaciada del sistema para código, rutas y URL.
- Radios contenidos (8–16 px) y píldoras solo para chips y estados excepcionales.
- Movimiento corto y funcional (120–240 ms) con soporte de `prefers-reduced-motion`.
- Overlays OBS con vidrio neutro paramétrico (`--ov-*`), no adaptados al tema claro/oscuro del panel.

## Colors

Paleta pizarra monocroma de baja saturación; el color es señal, no ambiente.

### Primary

- **Cian Pizarra** (#85ced1): acción primaria, acento, foco y enlace activo en tema oscuro. En tema claro se oscurece a #165c63 para mantener contraste.
- **Cian Pizarra Claro** (#a5dde0): hover del acento en oscuro.
- **Cian Pizarra Suave** (rgba(133, 206, 209, 0.14)): fondo de selección, chips y estado activo.
- **Sobre Acento** (#082629): texto e iconos sobre rellenos cian en oscuro; #ffffff en claro.

### Neutral

- **Lienzo** (#0f1216): fondo del panel en oscuro; en claro #f5f7fa.
- **Espacio de Trabajo** (#14191f): marco de la aplicación y barra lateral; en claro #eef2f6.
- **Superficie** (#1a2028): tarjetas y filas; en claro #ffffff.
- **Superficie Elevada** (#222a34): controles elevados y pestañas; en claro #f8fafc.
- **Superficie de Campo** (#11161c): inputs y selects; en claro #ffffff.
- **Borde** (#2b3542): separadores de 1 px; en claro #d3dbe5.
- **Borde Fuerte** (#6b7a8d): bordes de control y foco pasivo; en claro #7c8a9c.
- **Texto** (#eef2f7): texto principal; en claro #0f172a.
- **Texto Atenuado** (#a9b5c4): descripciones y etiquetas; en claro #445165.
- **Texto Tenue** (#8f9caf): metadatos y placeholders; en claro #5c6878.

### Semantic

- **Éxito** (#7bd3a0): estados conectados y confirmaciones; en claro #166534.
- **Advertencia** (#e6c06a): desconexión, espera o riesgo; en claro #8a4b0f.
- **Peligro** (#ff9a9a): errores y acciones destructivas; en claro #b42318.

### Overlay Studio

- **Superficie de Overlay** (#121216): base neutra de overlays OBS, independiente del tema del panel.
- **Texto de Overlay** (#f2f4f7) y **Atenuado de Overlay** (#abb2bd): legibilidad sobre fondos de transmisión.
- **Acento de Overlay** (#334155): tono sobrio parametrizable con `--ov-accent-tone`.

### Named Rules

**The One Accent Rule.** Un solo acento cian pizarra comunica acción y foco; cualquier otro color solo aparece como estado semántico o color de dato elegido por el usuario.

**The Neutral Platform Rule.** Las plataformas (TikTok, Twitch, Kick, YouTube) se muestran como etiquetas neutras; su identidad no se pinta con colores de marca.

## Typography

**Display / Body / Label-Mono Fonts:** Rubik variable (300–900, SIL OFL 1.1) es la única familia de interfaz, títulos y cifras en el panel, los overlays, el HUD y la pantalla de arranque. Se sirve localmente desde `examples/overlays/vendor/fonts/rubik-latin.woff2` (copia en `apps/tauri-desktop/web/fonts/`), siempre junto a `rubik-OFL.txt`. El archivo cubre caracteres latinos; otros alfabetos usan la fuente del sistema. La monoespaciada del sistema queda solo para código, rutas, IDs y URL.

### Hierarchy

- **Display** (Rubik, 600, 24 px, 1.25, -0.01em, `--text-4xl`): títulos de vista (h1).
- **Title** (Rubik, 600, 20 px, 1.25, -0.01em, `--text-3xl`): títulos de sección (h2).
- **Card** (Rubik, 600, 18 y 16 px, 1.25, -0.01em, `--text-2xl` y `--text-xl`): títulos de tarjeta (h3, h4).
- **Chat** (Rubik, 400, 14 px, 1.5, `--text-lg`): mensajes del chat y texto destacado.
- **Body** (Rubik, 400, 13 px, 1.5, `--text-base`): texto base y descripciones.
- **Label** (Rubik, 500, 13 px, 1.375, `--text-base`): botones, menús y etiquetas.
- **Caption** (Rubik, 500, 12 px, 1.375, `--text-sm`): ayudas, chips y metadatos.
- **Mono** (monoespaciada del sistema, 0.92em): código, rutas, IDs y URLs de overlay.
- **KPI** (Rubik, 600, 30 px, 1, tabular-nums, `--text-5xl`): contadores grandes; 22 px en las filas compactas de Inicio.

En el panel el mínimo es 12 px (11 px solo si 12 rompe un componente), el peso habitual es 500, el énfasis usa 600 y el texto pequeño no lleva espaciado extra. El 700 se reserva para casos excepcionales como la marca.

### Overlays y HUD

`examples/overlays/overlays/overlays-fonts.css` declara la fuente para todos los overlays y el HUD, fuera del `<style>` editable.

- **Títulos, nombres y cifras** (700): alertas, nombres del chat, metas y ranking; cifras con `tabular-nums`.
- **Mensaje del chat** (500, 18 px).
- **Etiquetas secundarias** (600, 13 px mínimo).
- **Cifras muy grandes** (800): reloj del temporizador.
- **HUD** (500–600, 12–14 px).

## Layout

- Rejilla de aplicación de dos columnas: barra lateral de 220 px (riel de 60 px cuando está plegada o abierta como panel) y área principal flexible a `100dvh`.
- El panel usa contenedores de sección con `container-type: inline-size`; las filas se apilan bajo 560 px de contenedor.
- Rejilla bento de 12 columnas con `gap: 16px`; tiles de 4 columnas y tiles anchos de 8; bajo 860 px todo ocupa 12 columnas.
- Ritmo de espaciado en múltiplos de 4/8 px: 4, 8, 12, 16, 20, 24 y 32 px.
- Los overlays OBS usan zonas seguras: 16 px por lado en horizontal; en vertical, 104 px arriba, 10 px derecha, 148 px abajo y 12 px izquierda, con compensación de 82 px a la derecha del chat para la barra de interacción de TikTok.
- La interfaz escribe en es-MX; el contenido usa medidas legibles y no depende de anchos fijos de pantalla.

## Elevation & Depth

La profundidad combina vidrio translúcido con un `backdrop-filter` por nivel (`blur(12px) saturate(140%)`), bordes de 1 px y sombras amplias y suaves; no se apilan sombras duras ni degradados decorativos.

**Shadow Vocabulary**

- `--glass-shadow` (oscuro: `0 8px 26px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.04)`): tarjetas, grupos y tiles de vidrio.
- `--color-shadow` (oscuro: `0 2px 6px rgba(0, 0, 0, 0.22), 0 16px 38px rgba(0, 0, 0, 0.38)`): toasts y contenedores flotantes.
- Sombra de botón primario: `0 8px 22px rgba(0, 0, 0, 0.22)`.
- Sombra de overlay: `--glass-shadow` paramétrica derivada de `--ov-shadow-intensity`.

### Named Rules

**The Single Glass Layer Rule.** Cada nivel de superficie usa como máximo un `backdrop-filter`; el vidrio no se anida dentro de otro vidrio para evitar borrosidad acumulada.

## Shapes

- Radios de control: 10 px (`--radius-sm`) para botones e inputs; 8 px para chips pequeños (`--radius-xs`).
- Radios de tarjeta y panel: 16 px (`--radius-lg`) en grupos, tarjetas y tiles; 12 px (`--radius-md`) en modales y toasts.
- Píldora completa (999 px) reservada para chips de filtro, badges y estados.
- Bordes siempre de 1 px; sin bordes laterales de color decorativos ni barras `::before` de acento.
- Avatares circulares (32 px; 24 px pequeño, 56 px grande) y puntos de estado de 7 px.

## Components

**Buttons.** Acción principal en cian pizarra sólido; secundaria en superficie con borde; fantasma sin borde para acciones terciarias; peligro solo cambia el color del texto. Todos miden 36 px de alto (26 px en variante pequeña), radio 10 px, texto 13 px y transición de 120 ms; hover eleva 1 px y active comprime ligeramente.

**Inputs.** Campos de 32 px de alto, fondo de campo, borde de control de 1 px y radio 10 px; foco con contorno de 2 px en el color de foco. Textarea con mínimo 72 px y resize vertical; selects sin apariencia nativa con flecha propia.

**Cards and Rows.** Las tarjetas `.card`, `.group`, `.tile` y `.kpi` comparten vidrio, borde y radio 16 px. Las filas tienen mínimo 60 px, padding 14–18 px y separador superior de 1 px; el texto queda a la izquierda y los controles a la derecha, apilados en contenedores estrechos.

**Chips and Badges.** Chips de filtro en píldora con fondo de acento suave; estado activo relleno de acento. Badges y pills reservados para excepciones, alertas y contadores de problema; un estado normal se muestra como texto atenuado.

**Navigation.** Barra lateral con lista directa bajo títulos fijos de grupo e ítems de 36 px con icono y etiqueta; el ítem activo usa fondo de acento suave y una marca lateral. Un solo botón la pliega a un riel de 60 px con un icono por sección; por debajo de 1100 px se despliega como panel superpuesto. La cabecera mide 60 px y reúne el título y la franja de conexiones.

**Dialogs and Toasts.** `<dialog>` nativo con `showModal()`, cierre por Escape y retorno de foco; nunca se abre un diálogo sobre otro. Los toasts aparecen centrados abajo con vidrio fuerte, radio 12 px y animación de 150 ms.

**Async States.** Un único patrón de carga: líneas skeleton de 11 px con shimmer de 1.4 s sobre elementos `.skeleton-line` o `.empty.is-loading`; los estados vacíos y de error usan borde discontinuo y texto centrado. Todo respeta `prefers-reduced-motion`.

**Overlays (Secondary Scope — examples/overlays).** Los overlays de OBS usan superficies de vidrio neutro con radio 16 px por defecto, blur de 20 px, borde al 14 % de opacidad y sombra paramétrica; su tipografía es Rubik y sus métricas se escalan con `--ov-density` y `--ov-font-scale`. Las URLs y tokens `--ov-*` se controlan desde la apariencia del panel sin recargar la página.

## Do's and Don'ts

### Do:

- **Do** usar los tokens de `examples/overlays/app/app.css` como fuente única del tema del panel y `overlays-theme.css` para los overlays de OBS.
- **Do** mantener el tema Oscuro (Nocturno) como predeterminado y derivar las variantes claras de la misma jerarquía semántica.
- **Do** reservar el acento cian pizarra para acción, foco y selección; verde, ámbar y rojo solo para estado semántico.
- **Do** escribir copy directo en es-MX y eliminar notas que repitan título, etiqueta o estado.
- **Do** usar un solo `backdrop-filter` por nivel, bordes completos de 1 px y radios de 10–16 px.
- **Do** reservar dimensiones para imágenes, iframes y contadores (`tabular-nums`) y usar el skeleton compartido para cargas.
- **Do** respetar `prefers-reduced-motion` y `prefers-reduced-transparency` y mantener foco visible por teclado.

### Don't:

- **Don't** usar `border-left` o `border-inline-start` decorativos, ni barras laterales en pseudo-elementos.
- **Don't** pintar plataformas con colores de marca ni añadir acentos decorativos fuera del cian pizarra.
- **Don't** usar badges o pills para estados normales (`Conectado`, `Activo`, `0 segmentos`) ni anidar modales `<dialog>`.
- **Don't** mezclar spinners con skeletons ni usar frases de relleno o marketing en la interfaz.
- **Don't** duplicar paletas o `@font-face` fuera de `app.css`; `multichat.css` no declara colores ni fuentes.
- **Don't** inventar testimonios, métricas, precios o capturas que no existan en el repositorio.
