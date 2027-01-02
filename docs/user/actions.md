# Reglas, voz y biblioteca

Una regla reacciona a lo que ocurre en tu directo: «cuando alguien me siga, reproduce un sonido y dale las
gracias». Se administran en **Alertas y eventos**, que tiene cuatro pestañas: **Reglas**, **Voz**, **Soundboard** e
**Historial**.

![Lista de reglas](../images/alertas.png)

## Crear una regla

1. Pulsa **Nueva regla**.
2. Elige una plantilla para guardarla al instante, o completa el formulario.
3. Escribe un nombre y elige la plataforma y el tipo de evento.
4. Añade condiciones si las necesitas.
5. Elige la acción y pulsa **Guardar regla**.

Hay plantillas para leer el chat y para agradecer seguidores, regalos, entradas a TikTok, compartidos, likes,
suscripciones y bits.

![Editor de una regla](../images/regla.png)

### Disparador y condiciones

Los eventos disponibles dependen de la plataforma. Con **Todas las plataformas** solo aparecen los que comparten
las cuatro.

**Condiciones y enfriamientos** muestra los filtros que aplican al evento, por ejemplo palabra clave, comando,
usuario, longitud del mensaje, cantidad mínima o regalos concretos. También puedes definir:

- **Roles permitidos**: quién puede activar la regla.
- **Enfriamiento global** y **Enfriamiento por usuario**: segundos de espera antes de repetirla.
- **Prioridad**: de 0 a 1000; el valor más alto tiene preferencia cuando coinciden varias reglas.

### Acciones

| Acción | Qué hace |
| --- | --- |
| Sonido | Reproduce un archivo elegido con **Seleccionar archivo** |
| Voz (TTS) | Lee un texto con la voz, velocidad y volumen que elijas |
| Cambiar escena OBS | Cambia a la escena indicada |
| Control de OBS | Cambia de escena o muestra, oculta y alterna una fuente |
| Contador | Suma, resta, fija o reinicia un contador, que se lee con `{count:clave}` |
| Webhook | Envía una petición HTTP `POST` a la dirección indicada |

Las acciones de OBS requieren la [conexión con OBS](./multichat.md#controlar-obs-desde-las-reglas). Las acciones
distintas de **Sonido** admiten un sonido previo en **Audio previo y opciones avanzadas**.

El texto acepta variables como `{nickname}`, `{message}`, `{giftName}` y `{count}`. El editor ofrece las que
corresponden al evento.

El webhook sale de tu equipo, así que también alcanza direcciones de tu red local. Espera hasta 5 segundos y no se
reintenta.

### Probar y administrar

Cada fila tiene un interruptor y los botones **Probar**, **Editar** y **Eliminar**. **Probar** simula la regla en
privado y reproduce su sonido o su voz en el panel.

**Saltar alerta** y **Saltar todas** controlan la cola del [overlay de alertas](./overlays.md#alertas).
**Historial** muestra los eventos especiales y las reglas ejecutadas.

## Voz

La aplicación incluye una voz local en español de México (`claude — es_MX`), que funciona sin conexión. En la
aplicación de escritorio elige esa voz: la salida nativa no reproduce las voces del sistema.

La pestaña **Voz** reúne estos ajustes:

- **Usar cola con filtros anti-spam** y sus límites de caracteres, mensajes repetidos y espera por usuario.
- **Idioma de alertas**: español (México) o inglés. Los nombres de regalos se traducen antes de evaluar las reglas.
- **Leer solo comentarios en español**: omite los comentarios claramente en inglés.
- **Voz y velocidad por plataforma**.

Guarda con **Guardar ajustes TTS**. La barra **Cola de lectura** permite **Saltar**, **Vaciar cola** y
**Silenciar**.

La voz lee los emojis permitidos, resume las repeticiones y omite el contenido bloqueado. Los nombres con letras
decorativas se normalizan en la voz y en el chat. Consulta [Moderación](./moderation.md).

Para usar otras voces Piper, apunta la variable `AFKLIVEDESK_VOICES_DIR` a una carpeta con sus archivos `.onnx` y
`.onnx.json`, reinicia y pulsa **Actualizar voces** en el editor.

## Soundboard

Pulsa **Añadir pad** y define nombre, categoría, color, audio, volumen y atajo. El atajo puede ser F1–F12 o una
combinación con Ctrl, Alt o Shift. En la aplicación de escritorio funciona aunque estés en otro programa.

## Biblioteca

![Biblioteca de sonidos](../images/biblioteca.png)

- **Mis archivos** filtra sonidos, imágenes y videos. Sube archivos con el botón o arrastrándolos.
- Al seleccionar un archivo puedes escucharlo o verlo, renombrarlo, abrir su carpeta, eliminarlo y consultar qué
  reglas lo usan. **Usar en una regla** crea una regla con ese sonido.
- **Explorar** busca sonidos en MyInstants, imágenes en Openverse y videos en Wikimedia Commons, y guarda una copia.
  Revisa la licencia de cada archivo antes de usarlo en un directo.
- **Grabar sonido** graba hasta 30 segundos con tu micrófono, permite recortar y guarda un WAV. Si negaste el
  acceso, actívalo en **Configuración de Windows → Privacidad → Micrófono**.

Las reglas solo reproducen sonidos. Las imágenes y los videos se pueden guardar y consultar en la biblioteca.

## Dónde se guarda

La aplicación usa `%APPDATA%\app.afklivedesk.desktop`: las reglas están en `multichat/rules.json` y los archivos en
`media`. El servidor de línea de comandos usa `~/.afklivedesk` o la carpeta de `--data-dir`.

## Límites

- Hasta 200 reglas y 10 pasos por regla.
- Archivos de hasta 25 MB: MP3, WAV, OGG y M4A; PNG, JPG, GIF y WebP; MP4 y WebM.
- La salida nativa de la aplicación reproduce WAV, MP3 y OGG.
- Webhooks con direcciones de hasta 2048 caracteres y cuerpos de hasta 4000.
- Los pasos de imagen o video creados en versiones anteriores se descartan al cargar las reglas.
