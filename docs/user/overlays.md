# Overlays

Los overlays son páginas que AFK Live Desk sirve en tu equipo y que OBS muestra como fuente de navegador. Se
configuran en **OBS Studio**.

![Escena completa en OBS Studio](../images/obs.png)

| Overlay | Ruta | Qué muestra |
| --- | --- | --- |
| [Chat](#chat) | `/overlays/chat.html` | Mensajes y, si quieres, eventos |
| [Alertas](#alertas) | `/overlays/alerts.html` | Regalos, seguidores, suscripciones, compartidos, bits y raids |
| [Objetivo](#objetivo) | `/overlays/goal.html` | Progreso hacia una meta |
| [Ranking](#ranking) | `/overlays/leaderboard.html` | Los espectadores más destacados |
| [Temporizador](#temporizador) | `/overlays/timer.html` | Cuenta atrás que suma tiempo con eventos |
| [HUD](#hud) | `/overlays/hud.html` | Espectadores, resumen y chat |
| [Escena completa](#escena-completa) | `/overlays/scene.html` | Chat, alertas, objetivo y ranking en una fuente |

## Añadir un overlay a OBS

1. Abre **OBS Studio** en AFK Live Desk y elige un overlay.
2. Pulsa **Copiar URL**. **Todas las URLs** muestra la lista completa.
3. En OBS, añade una fuente **Navegador** y pega la URL.
4. Usa 1920×1080, o 1080×1920 para un directo vertical.

La aplicación debe seguir abierta, aunque esté en la bandeja. Usa el puerto 8090; el servidor de línea de comandos
usa el 8080.

## Editar en OBS Studio

La vista previa admite **16:9**, **9:16**, **Acercar** y varios fondos de muestra. **Enviar evento de prueba** e
**Iniciar prueba continua** generan eventos que también ejecutan tus reglas.

### Contenido

Las opciones de **Contenido** se guardan en el servidor y llegan al instante a los overlays abiertos. Solo se
guardan las que modificas, y tienen prioridad sobre el mismo parámetro en la URL. **Restablecer contenido** las
borra. Cambiar la métrica recarga el overlay.

El interruptor **Feed multichat** hace que la URL use los eventos de todas las plataformas (`multichat=1`).
Desactívalo para seguir solo una sesión de TikTok con `username`.

`username`, `token`, `multichat`, `id`, `reset`, `demo` y `layout` siempre se leen de la URL. Añade `live=0` para
que una fuente ignore el contenido guardado.

## Apariencia

![Editor de estilo](../images/obs-estilo.png)

La pestaña **Estilo** afecta solo al overlay seleccionado y es independiente del tema de la aplicación.

- **Diseño**: cuatro diseños por overlay. **Volver al clásico** recupera el diseño predeterminado.
- **Texto**: tipografía, grosor, tamaño y legibilidad.
- **Color y forma**: colores, opacidad del fondo y esquinas.
- **Posición**: una cuadrícula de 3×3 y la animación de entrada.
- **Avanzado**: opacidad general, espaciado, radio exacto, borde, sombra, desenfoque, tamaño máximo, texto
  secundario y transparencia del lienzo.

Cada control modificado se puede restablecer por separado, y **Restablecer estilo** los restablece todos.

| Overlay | Diseños | Opciones propias |
| --- | --- | --- |
| Chat | Sólido, Contorno, Burbuja, Franja | Dirección de apilado |
| Alertas | Cartel, Cinta, Píldora, Franja | Ancho, lado de la imagen, indicador de tiempo, efectos, mayúsculas |
| Objetivo | Bloques, Anillo, Línea, Limpio | Ancho, forma y lugar de la barra, partículas, mayúsculas |
| Ranking | Podio, Tarjetas, Tabla, Limpio | Ancho, forma del avatar, líder destacado, mayúsculas |
| Temporizador | Digital, Cinta, Píldora, Limpio | Mayúsculas, aviso parpadeante |
| HUD | Lista, Franja, Burbuja, Tarjetas | Mensajes en una línea, borde difuminado |

En el diseño clásico de **Alertas**, cada tipo de evento tiene su propio color, icono y animación, iguales en
todas las plataformas: seguidor, regalo, compartido, suscripción, renovación, suscripciones regaladas, bits y
raid. Un color de resaltado propio sustituye los colores por evento, y una animación de entrada elegida a mano
sustituye la entrada de la tarjeta. El diseño clásico de **Ranking** destaca al líder y marca los tres primeros
puestos.
El diseño clásico de **Objetivo** usa un solo tono gris azulado para todas las métricas y plataformas. Al
completarse, el icono cambia a una marca de verificación.

Todos los diseños de **Objetivo** comparten las mismas animaciones. Cada avance mueve la barra y deja caer una
lluvia ligera de partículas por toda la pantalla, con la figura de la métrica (corazones para los likes) y el
color de la barra. Las ráfagas se agrupan para limitar la cantidad. **Partículas** apaga la lluvia, y el
movimiento reducido desactiva todas las animaciones.

### Presets

La barra superior de **Estilo** muestra el preset activo y permite guardar o descartar cambios. Se incluyen
**Clásico**, **Sin fondo**, **Papel**, **Noche** y, salvo en el chat, **Arcade**. El menú de cada preset ofrece
**Aplicar a todos los overlays**, renombrar, duplicar, exportar y eliminar. **Importar…** acepta presets exportados.

Un preset guarda solo el estilo. Los presets se almacenan en el servidor (`obs.appearancePresets`).

### Cómo se sincroniza

La URL no cambia al editar el estilo. Cada overlay lee la apariencia de `GET /api/multichat/status` y recibe los
cambios por `/ws/multichat` (`settings.update`), `postMessage` y el `BroadcastChannel` `afklivedesk:appearance`.

Para fijar un valor en una sola fuente, añádelo a la URL. Los demás siguen los cambios del editor.

| Parámetro | Por defecto | Significado |
| --- | --- | --- |
| `ov_opacity` | `1` | Opacidad general, de 0 a 1 |
| `ov_translucent` | `0.86` | Opacidad del fondo, de 0 a 1 |
| `ov_transparent` | `1` | `1` deja el lienzo transparente |
| `ov_blur` | `20` | Desenfoque en px, de 0 a 100 |
| `ov_radius` | `16` | Radio de esquinas en px, de 0 a 50 |
| `ov_border_opacity` | `0.14` | Opacidad del borde, de 0 a 1 |
| `ov_shadow` | `0.12` | Intensidad de la sombra, de 0 a 1 |
| `ov_density` | `1` | Espaciado, de 0.5 a 2 |
| `ov_font_scale` | `1` | Escala del texto, de 0.75 a 1.5 |
| `ov_accent` | `#334155` | Color de acento `#rrggbb` |

Ejemplo: `/overlays/chat.html?multichat=1&ov_accent=%2322c55e`

## Parámetros comunes

Todos los overlays aceptan `token` cuando el servidor lo exige. Sin `multichat=1`, `username` indica la sesión de
TikTok; su valor por defecto es `demo`, salvo en alertas.

## Chat

`/overlays/chat.html`. Las preguntas de TikTok se distinguen con un `?`.

| Parámetro | Por defecto | Significado |
| --- | --- | --- |
| `max` | `12` | Mensajes en pantalla |
| `fade` | `30` | Segundos antes de ocultar un mensaje; `0` los conserva |
| `gifts`, `follows`, `subs`, `shares`, `joins` | no | `1` incluye ese tipo de evento |
| `platforms` | todas | Lista separada por comas: `tiktok`, `twitch`, `kick`, `youtube` |
| `avatar`, `badges`, `platformIcon` | sí | `0` oculta ese elemento |
| `time` | no | `1` muestra la hora |
| `hideCommands` | no | `1` oculta mensajes que empiezan con `!` |

## Alertas

`/overlays/alerts.html`. Muestra una alerta a la vez. Un combo de regalos genera una sola alerta al terminar.

| Parámetro | Por defecto | Significado |
| --- | --- | --- |
| `username` | automático | Sin él, sigue al canal que observa el servidor |
| `demo` | no | `1` usa eventos ficticios |
| `min` | `1` | Monedas mínimas para alertar un regalo |
| `duration` | `5` | Segundos en pantalla |
| `gifts`, `follows`, `subs`, `shares`, `specials` | sí | `0` desactiva ese tipo; `specials` son bits y raids |
| `giftImage`, `kicker`, `detail`, `thanks` | sí | `0` oculta la imagen, el tipo, el detalle o el agradecimiento |
| `textGift`, `textFollow`, `textSub`, `textShare` | según el tipo | Texto propio con `{usuario}` y `{regalo}` |

**Saltar alerta** y **Saltar todas** actúan sobre todas las copias abiertas, incluida la de OBS.

## Objetivo

`/overlays/goal.html`. En metas de likes, la barra toma el color de la plataforma del último like.

Con el chat unificado (`multichat=1`), la meta de likes conserva el mayor valor entre la suma de las ráfagas
recibidas y el total de la sala que informa TikTok. Así no se queda atrás si se abre a mitad del directo o se
pierde alguna ráfaga.

| Parámetro | Por defecto | Significado |
| --- | --- | --- |
| `metric` | `likes` | `likes`, `diamonds` (monedas), `follows`, `shares` o `viewers` |
| `target` | `1000` | Meta |
| `label` | según la métrica | Etiqueta |
| `readout` | `both` | `both`, `count` o `percent` |
| `countMode` | `both` | `both` (40 / 100), `current` (40) o `left` (Faltan 60) |
| `barSize` | `16` | Grosor de la barra en px |
| `icon` | sí | `0` oculta el icono |
| `doneText` | ninguno | Texto al completar la meta |
| `hideDone` | no | `1` oculta la barra poco después de completarla |

## Ranking

`/overlays/leaderboard.html`. Los totales de regalos y likes son por directo y sobreviven a una recarga de OBS. No
se cuentan los eventos ocurridos con la página cerrada. Con `metric=points` muestra los
[puntos](./points.md).

| Parámetro | Por defecto | Significado |
| --- | --- | --- |
| `metric` | `gifts` | `gifts`, `likes`, `both` o `points` |
| `limit` | `5` | Filas por columna, de 1 a 10 |
| `title` | según la métrica | Encabezado |
| `id` | `default` | Nombre de los totales guardados |
| `reset` | no | `1` borra los totales al cargar |
| `avatar`, `score`, `header`, `share`, `unit`, `meter` | sí | `0` oculta ese elemento |
| `medals` | no | `1` muestra medallas en los tres primeros |
| `minScore` | `0` | Puntuación mínima para aparecer |
| `emptyText` | según la métrica | Texto cuando está vacío |
| `hideEmpty` | no | `1` oculta el ranking vacío |

## Temporizador

`/overlays/timer.html`. Cuenta atrás para subathons. El tiempo restante sobrevive a una recarga. Al llegar a cero
deja de sumar. Los eventos repetidos al reconectar no suman tiempo.

| Parámetro | Por defecto | Significado |
| --- | --- | --- |
| `start` | `60` | Minutos iniciales |
| `max` | sin tope | Tope de minutos restantes |
| `perCoin` | `10` | Segundos por moneda |
| `perFollow` | `30` | Segundos por seguidor |
| `perSub` | `300` | Segundos por suscripción |
| `perShare` | `0` | Segundos por compartido |
| `label` | `Subathon` | Etiqueta |
| `format` | `full` | `full`, `auto` (sin horas bajo una hora) o `minutes` |
| `showLabel`, `toasts`, `toastName` | sí | `0` oculta la etiqueta, los avisos o el nombre en ellos |
| `warn` | no | Minutos restantes para mostrar el color de aviso |
| `doneText` | `¡Se acabó el tiempo!` | Texto final |
| `id` | `default` | Nombre del tiempo guardado |
| `reset` | no | `1` reinicia en cada carga |

**Reiniciar temporizador** reinicia todas las copias abiertas. Cambiar el tiempo inicial también lo reinicia.

## HUD

`/overlays/hud.html`. La ventana flotante se configura en [HUD Flotante](./desktop.md#hud-flotante).
**Diseño del HUD** abre su editor, donde puedes ocultar secciones (`viewers`, `session`, `strip`) y partes de cada
mensaje (`avatar`, `platform`, `badge`, `time`), y fijar un `title`.

- El encabezado muestra solo las plataformas conectadas y un total combinado de likes.
- El selector del encabezado filtra el chat: **Todo el chat**, **Seguidores**, **Suscriptores**, **Moderadores**,
  **Gifters** u **Ocultar chat**. Si TikTok no informa si alguien te sigue, sus mensajes se conservan.
- Si subes para leer, un botón te devuelve al último mensaje.
- **Opciones avanzadas** admite HTML, CSS y JavaScript propios. El código dispone de `window.hudApi` (`config`,
  `viewers`, `feed` y `onEvent(handler)`). **Restaurar plantilla base** recupera el ejemplo.

## Escena completa

`/overlays/scene.html`. Reúne chat, alertas, objetivo y ranking. Cada parte conserva su contenido y su estilo.

| Parámetro | Por defecto | Significado |
| --- | --- | --- |
| `username`, `token`, `multichat`, `layout`, `live` | | Se pasan a todas las partes |
| `showChat`, `showAlerts`, `showGoal`, `showBoard` | sí | `0` omite esa parte |
| `chatQuery`, `alertsQuery`, `goalQuery`, `boardQuery` | ninguno | Parámetros extra, codificados, para una parte |

**Estilo** ofrece cuatro disposiciones (Esquinas, Espejo, Columna, Inferior), escala y margen. Una parte con
posición fija en su propio estilo se queda ahí.

## Crear tu propio overlay

Guarda un archivo HTML en la carpeta que sirve el servidor (`--static`) e importa el cliente:

```html
<script type="module">
  import { AfkLiveDesk } from "/afklivedesk.js";

  const live = new AfkLiveDesk(); // lee ?username= y ?token= de la URL

  live.on("chat", (e) => console.log(`${e.user.nickname}: ${e.comment}`));
  live.on("gift", (e) => {
    if (e.streaking) return; // espera al final del combo
    console.log(`${e.user.nickname} envió ${e.repeatCount}× ${e.giftName}`);
  });
  live.on("status", (s) => console.log(s.state, s.stats.viewers));
  live.on("error", (err) => console.warn(err.message));
</script>
```

Inserta el texto de los eventos con `textContent` y acepta solo imágenes `http:` o `https:`. Las opciones y los
eventos están en la [biblioteca de código](./library.md).
