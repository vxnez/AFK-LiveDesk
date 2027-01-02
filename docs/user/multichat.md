# Panel y multichat

## El panel

La barra lateral agrupa las secciones. Puedes plegarla con el botón superior; en ventanas de menos de 1100 px se
muestra como una columna de iconos.

| Grupo | Sección | Para qué sirve |
| --- | --- | --- |
| | Inicio | Contadores de la sesión, mensajes recientes y actividad |
| En directo | Multichat | Chat y eventos de todas las plataformas |
| En directo | HUD Flotante | [Ventana flotante](./desktop.md#hud-flotante) sobre otras aplicaciones |
| Transmisión | RTMP TikTok | [Transmisión a TikTok](./desktop.md#transmitir-a-tiktok-live-por-rtmp) desde OBS |
| Transmisión | OBS Studio | [Overlays](./overlays.md) y conexión con OBS |
| Automatización | Alertas y eventos | [Reglas, voz y soundboard](./actions.md) |
| Automatización | Biblioteca | [Sonidos y archivos](./actions.md#biblioteca) |
| Pie | Configuración | Cuentas, interfaz, audio y datos |
| Pie | Actualizaciones | [Versión y canal](./desktop.md#actualizaciones) |

![Pantalla de inicio](../images/inicio.png)

Mientras no hay actividad, **Inicio** propone los primeros pasos.

## Conectar plataformas

La barra superior muestra el estado de OBS y de cada plataforma en todas las secciones. Pulsa un icono, o
**Gestionar** en Inicio, para abrir **Conexiones**. Desde ahí conectas, desconectas y usas
**Reconectar desconectadas**. **Ajustes de la cuenta** lleva a las opciones guardadas.

![Panel de conexiones](../images/conexiones.png)

| Plataforma | Qué necesitas | Enviar mensajes |
| --- | --- | --- |
| TikTok LIVE | Usuario o URL del LIVE | No |
| Twitch | Client ID y autorización de tu cuenta | Sí |
| Kick | Nombre del canal | No |
| YouTube | URL o ID del directo | No |

### TikTok LIVE

Escribe el usuario y pulsa **Conectar**. Se reciben chat, regalos, likes, seguidores, compartidos, entradas,
suscripciones, preguntas, espectadores y el fin del directo. Con el usuario `demo` recibes eventos ficticios.

La conexión es de solo lectura. Para borrar comentarios o bloquear usuarios, usa TikTok LIVE Studio o la app de
TikTok.

### Twitch

1. Crea una aplicación en la [consola de desarrolladores de Twitch](https://dev.twitch.tv/console/apps).
2. En **OAuth Redirect URLs** añade `https://localhost:8080/callback`. La consola exige una URL, aunque esta
   conexión no la usa.
3. Elige una categoría y el tipo de cliente **Público**.
4. Copia el **Client ID** en **Configuración → Cuentas → Twitch**. Si dejas el canal vacío, se usa el de tu cuenta.
5. Pulsa **Guardar** y luego **Autorizar cuenta**. Confirma el código en la página de Twitch que se abre.

Se solicitan los permisos `user:read:chat`, `user:write:chat`, `user:bot`, `channel:bot`, `bits:read`,
`channel:read:subscriptions` y `moderator:read:followers`.

### Kick y YouTube

Kick usa el chat público del canal. YouTube lee el chat público de un directo, incluidos Super Chats y miembros,
sin cuenta de Google.

En **Configuración → Cuentas**, Twitch, Kick y YouTube tienen las opciones **Activar integración** y
**Conectar al iniciar**.

## Multichat

![Multichat con eventos de prueba](../images/multichat.png)

Cada mensaje muestra la plataforma, el avatar, las insignias y los emotes. En ventanas anchas y sin filtro de tipo,
los eventos van en una columna aparte y los regalos destacados aparecen arriba.

- **Filtros**: por plataforma y por tipo (Mensajes, Regalos, Follows, Subs y Especiales).
- **Buscar**: por usuario o por texto.
- **Pausar**: detiene la vista para leer con calma.
- **Voz**: **Silenciar**, **Saltar audio** y **Vaciar cola**.
- **Más**: **Probar evento**, **Prueba continua**, **Siguiente evento**, **Limpiar pruebas** y **Limpiar vista**.
- **Enviar**: escribe en Twitch con tu cuenta autorizada.

> Los eventos de prueba ejecutan tus reglas de verdad, incluidos sonidos, acciones de OBS y webhooks. Si tienes un
> canal de TikTok configurado, también pueden sumar puntos. Para revisar una sola regla sin esos efectos, usa su
> botón **Probar**.

El historial vive en memoria, guarda entre 100 y 5000 eventos (1000 por defecto) y se pierde al cerrar la
aplicación. Dos usuarios con el mismo nombre en plataformas distintas se tratan por separado.

## Audio en OBS

La aplicación de escritorio reproduce los sonidos y la voz Piper por su cuenta. Elige una de estas formas de
llevarlos a OBS.

### Capturar solo la aplicación

1. Reproduce un sonido en la aplicación para que Windows la registre.
2. En OBS, añade **Captura de audio de aplicación** y elige **AFK Live Desk**.
3. Silencia el audio del escritorio en OBS si no quieres duplicarlo.

### Usar una salida dedicada

En **Configuración → Audio → Salida de la app de escritorio** elige un dispositivo, por ejemplo un cable de audio
virtual, y compruébalo con **Probar salida**. Después añade esa salida como fuente de audio en OBS. Si el
dispositivo desaparece, la aplicación vuelve al predeterminado.

### Usar el reproductor dentro de OBS

Es la opción indicada con el [servidor de línea de comandos](./server.md).

1. Copia la URL de **Reproductor de audio** en **Configuración → Audio → Fuentes para OBS**.
2. Añádela en OBS como fuente **Navegador** y activa **Controlar audio vía OBS**.

Si combinas esta opción con la captura de la aplicación, el audio sonará dos veces.

## Controlar OBS desde las reglas

Los overlays no necesitan esta conexión. Actívala solo para que las reglas cambien escenas o fuentes.

1. En OBS, abre **Herramientas → Ajustes del servidor WebSocket** y actívalo.
2. En AFK Live Desk, abre **OBS Studio → Conexión OBS** y marca **Activar control de OBS**.
3. Escribe la URL (`ws://127.0.0.1:4455` por defecto) y la contraseña, pulsa **Guardar conexión** y luego
   **Conectar**.

## Configuración

![Ajustes de interfaz](../images/configuracion.png)

El buscador encuentra ajustes de cualquier sección.

- **Cuentas**: canales guardados y opciones de cada plataforma. **Copiar identidades** copia un resumen.
- **Interfaz**: doce temas (Porcelana, Graphite, Sandstone, Slate, Sage y Espresso, en versión clara y oscura),
  opciones del chat y tamaño del historial. El tema no afecta a los overlays.
- **Audio**: salida de la aplicación, reproducción en la ventana y fuentes para OBS.
- **Datos**: espacio de la biblioteca, respaldo completo en `.zip` y descarga de ajustes en `.json`. Antes de
  restaurar un respaldo se crea una copia de seguridad.

La autorización de Twitch y la contraseña de OBS se guardan solo en memoria. Vuelve a introducirlas después de
cerrar la aplicación por completo.

## Solución de problemas

| Problema | Qué revisar |
| --- | --- |
| La aplicación muestra un error de puerto | Libera el puerto 8090 o cambia `AFKLIVEDESK_DESKTOP_PORT` |
| TikTok no conecta | Comprueba el usuario, que el LIVE sea público y desactiva la VPN |
| Twitch no conecta | Revisa el Client ID, que la aplicación sea pública y que hayas autorizado la cuenta |
| OBS no conecta | Activa el servidor WebSocket en OBS y revisa el puerto y la contraseña |
| No se oye la voz | Elige la voz local en la regla y comprueba que la cola no esté silenciada |
| OBS no ofrece la aplicación como fuente de audio | Reproduce un sonido y vuelve a abrir las propiedades de la fuente |
| Un overlay no reacciona | Comprueba que la aplicación siga abierta y copia de nuevo la URL desde **OBS Studio** |
