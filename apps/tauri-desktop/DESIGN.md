---
name: AFK Live Desk Desktop
description: Consola de escritorio sobria con doce temas y overlays personalizables para OBS.
colors:
  canvas: "#0a0a0a"
  workspace: "#141414"
  surface: "#171717"
  surface-raised: "#1f1f1f"
  surface-overlay: "#272727"
  surface-sunken: "#050505"
  surface-field: "#111111"
  border: "#262626"
  border-strong: "#525252"
  text: "#f5f5f5"
  text-muted: "#a3a3a3"
  text-faint: "#737373"
  accent: "#8a8a8a"
  accent-strong: "#a3a3a3"
  accent-soft: "rgba(138, 138, 138, 0.14)"
  on-accent: "#0a0a0a"
  status-success: "#7bd3a0"
  status-warning: "#e6c06a"
  status-danger: "#ff9a9a"
  glass-surface: "rgba(23, 23, 23, 0.82)"
  glass-surface-strong: "rgba(31, 31, 31, 0.94)"
  glass-border: "rgba(255, 255, 255, 0.05)"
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
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "12px"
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

# Sistema de diseño: AFK Live Desk

## Visión general

Una mesa de control para usar durante un directo. La jerarquía se apoya en superficies, espaciado y foco. Los valores del encabezado corresponden al tema predeterminado, Graphite oscuro.

- Doce temas con la misma estructura semántica.
- Rubik en toda la interfaz y cifras tabulares.
- Radios contenidos y bordes de 1 px.
- Movimiento breve y funcional, desactivado con `prefers-reduced-motion`.
- Overlays con estilo propio, independiente del tema del panel.

## Color

Los tokens `--color-*` viven en `examples/overlays/app/app.css`. Hay seis familias (Porcelana, Graphite, Sandstone, Slate, Sage y Espresso), cada una en versión clara y oscura, seleccionadas con `data-theme` (por ejemplo `graphite-dark`).

- `--color-bg`, `--color-surface`, `--color-surface-raised` y `--color-surface-overlay` ordenan la profundidad.
- `--color-text`, `--color-text-muted` y `--color-text-faint` ordenan el texto.
- `--color-action` y `--color-accent` marcan la acción principal, el foco y la selección.
- Verde, ámbar y rojo indican estado. Los iconos de plataforma conectada pueden mostrar su color.

## Tipografía

Rubik variable (OFL 1.1), servida localmente. La monoespaciada del sistema se reserva para código, rutas y URL.

| Uso | Tamaño | Peso |
| --- | --- | --- |
| Contadores | 30 px | 600 |
| Título de vista | 20–24 px | 600 |
| Título de tarjeta | 16 px | 600 |
| Chat | 14 px | 400 |
| Texto y controles | 13 px | 400–500 |
| Ayudas y metadatos | 12 px | 400–500 |

Los overlays usan Rubik por defecto y ofrecen Inter, Instrument Sans, Alata y Spline Sans Mono.

## Disposición

- Barra lateral con grupos fijos, plegable a una columna de iconos. Por debajo de 1100 px se abre sobre el contenido.
- Cabecera con el título de la sección y la franja de conexiones.
- Editores e inspectores en paneles laterales, con la vista previa o la lista siempre visible.
- Espaciado en múltiplos de 4 px.

## Profundidad y forma

La profundidad viene sobre todo del contraste entre superficies y de bordes de 1 px. Las sombras marcadas se reservan para menús, avisos y diálogos. Radios: 6 px en chips, 8 px en controles, 12 px en paneles y 14 px en modales.

## Componentes

- **Botones:** principal relleno, secundario con borde y terciario sin borde.
- **Campos:** fondo propio, borde de 1 px y foco visible.
- **Navegación:** iconos Lucide con etiqueta; el elemento activo usa un fondo suave.
- **Paneles laterales:** conexiones, editor de reglas, ajustes de cuenta y conexión con OBS.
- **Inspector de overlays:** pestañas Contenido y Estilo, grupos plegables y restablecimiento por control.
- **Diálogos:** `<dialog>` nativo, cierre con Escape y retorno del foco.
- **Avisos:** centrados abajo, con límite de avisos simultáneos.
- **Overlays:** tokens `--ov-*` en `overlays-theme.css` y diseños en `overlays-designs.css`.

## Pautas

- Usa los tokens semánticos para que cada cambio funcione en los doce temas.
- Escribe en español de México, directo y sin repetir lo que ya dice el título.
- Reserva espacio para imágenes, vistas previas y cifras.
- Mantén foco visible y respeta `prefers-reduced-motion` y `prefers-reduced-transparency`.
- Evita colores fijos en componentes, barras decorativas, diálogos anidados y datos inventados.
