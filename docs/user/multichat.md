# AFK Live Desk (Windows)

AFK Live Desk es una aplicación de escritorio para Windows
con motor propio de TikTok LIVE que añade Twitch, un chat
unificado, una interfaz nueva y control de OBS por WebSocket. El shell de
escritorio es **Tauri v2** (`apps/tauri-desktop`): un ejecutable Rust que lanza
el servidor como proceso hijo (_sidecar_). El instalador se genera con NSIS y no
necesita Bun ni una terminal para funcionar.

- Instalador: se compila en
  `apps/tauri-desktop/src-tauri/target/release/bundle/nsis/` (ver sección 10).
- Aplicación instalada: acceso directo **AFK Live Desk** en el escritorio y
  en el menú Inicio.
- Servidor local: `http://127.0.0.1:8090/`
- Documento de arquitectura: [../ARCHITECTURE.md](../ARCHITECTURE.md)

## Recorrido por el panel

### Barra superior

La cabecera muestra el título de la sección y la misma franja de conexiones en todas
las vistas. OBS indica su estado con texto y cada plataforma aparece como icono: a
color y con un punto lleno si está conectada, con un anillo mientras conecta o
reconecta, con un rombo si hay un error y atenuada si está desconectada. Pasa el
cursor por un icono para ver el canal.

Pulsa cualquier icono para abrir el panel **Conexiones** sin salir de la sección.
Desde ahí conectas o desconectas, abres los ajustes de cada cuenta y usas
**Reconectar desconectadas**. En Inicio, la franja va acompañada de los avisos y de
**Gestionar**. En ventanas estrechas solo se ven los iconos.

### Barra lateral

Todas las secciones están siempre a la vista:

- **Inicio**, sin grupo.
- **En directo**: Multichat y HUD Flotante.
- **Transmisión**: RTMP TikTok y OBS Studio.
- **Automatización**: Alertas y eventos y Biblioteca.
- Al pie: Configuración y Actualizaciones. Un punto avisa cuando hay una versión
  nueva en el canal que sigues.

El botón de arriba pliega o despliega la barra. Por debajo de 1100 px de ancho queda
como un riel de iconos que muestra el nombre al pasar el cursor o enfocar con el
teclado; si la despliegas, flota sobre el contenido. El pie indica si el servidor
está activo y enlaza al repositorio en GitHub. La versión instalada está en
**Actualizaciones**.

### Secciones

- **Inicio**: contadores de la sesión, mensajes recientes y actividad. Mientras no
  hay mensajes, propone los primeros pasos.
- **OBS Studio**: elige el overlay arriba y edítalo en las pestañas **Contenido** y
  **Estilo**. La vista previa admite 16:9, 9:16, acercamiento y fondos de muestra.
  **Todas las URLs** y **Conexión OBS** abren paneles laterales.
- **HUD Flotante**: arrastra la ventana sobre el monitor simulado o tira de su esquina.
  Las coordenadas exactas están en **Opciones avanzadas**.
- **RTMP TikTok**: asistente en cuatro pasos (Cuenta, Requisitos, Directo y Emitir).
- **Multichat**: en ventanas anchas y sin filtro de tipo, los eventos van en una columna
  aparte. Filtros, voz y pruebas están en menús de la barra.
- **Alertas y eventos**: pestañas Reglas, Voz, Soundboard e Historial. El editor de
  reglas se abre en un panel lateral.
- **Biblioteca**: galería con inspector. **Explorar** busca en fuentes externas.
- **Configuración**: cuatro secciones con buscador, descritas abajo.
- **Actualizaciones**: compara los canales Estable y Canary.

**Configuración** tiene cuatro secciones:

- **Cuentas**: una fila por plataforma con el canal guardado y sus opciones. Al
  abrirla puedes cambiar el canal, activar la integración y elegir si conecta al
  iniciar; en Twitch también autorizas o cierras sesión. El estado en vivo y los
  botones para conectar o desconectar están en la barra superior, y **Ir a
  conexiones** abre ese panel. Desde el panel, **Ajustes de la cuenta** vuelve aquí.
  **Copiar identidades** copia el resumen de las cuatro plataformas.
- **Interfaz**: los grupos **Tema** (12 temas con vista previa), **Chat** e
  **Historial**. Los ajustes de chat e historial, incluidos el modo compacto y la
  hora, se guardan solos.
- **Audio**: la salida de la app de escritorio, la reproducción en esta ventana y
  las fuentes para OBS.
- **Datos**: **Almacenamiento** muestra el espacio de la biblioteca y abre su
  carpeta. **Respaldo y restauración** exporta e importa el respaldo `.zip` y
  descarga solo los ajustes en `.json`.

El buscador encuentra ajustes de cualquier sección y también reconoce los nombres
anteriores (Conexiones, Apariencia, Chat y Almacenamiento). En ventanas estrechas
las secciones pasan a una fila sobre el contenido.

Los iconos del panel (Lucide, licencia ISC) se transforman al seleccionar, abrir, cerrar
o alternar un control. Si el sistema pide reducir el movimiento, cambian sin animación.

## 1. Requisitos

- Windows 10 u 11, 64 bits.
- Una cuenta de TikTok con un LIVE público para la conexión de TikTok.
- Una aplicación de Twitch (solo el **Client ID**; no se necesita secreto) para
  el chat de Twitch.
- OBS Studio 28 o posterior si una regla debe hablar con OBS por WebSocket v5.
- No hace falta instalar Node, Bun ni dependencias: el instalador incluye
  el shell Tauri (usa WebView2, ya presente en Windows 10/11) y el servidor
  compilado como ejecutable autónomo.

## 2. Instalación

1. Ejecuta el instalador NSIS (p. ej. `AFK Live Desk_1.0.0_x64-setup.exe`).
2. Elige la carpeta de instalación. El instalador crea los accesos directos y la
   entrada de desinstalación.
3. Si Windows SmartScreen avisa de que el archivo no está firmado, pulsa
   **Más información** y después **Ejecutar de todas formas**. El instalador de
   esta versión no tiene firma de código.
4. Abre **AFK Live Desk**. La app inicia el servidor sidecar en
   `127.0.0.1:8090` y carga el panel nuevo.

La app usa el puerto 8090 (`AFKLIVEDESK_DESKTOP_PORT` para cambiarlo), deliberadamente
distinto del 8080 del servidor de línea de comandos, para que ambos puedan
convivir. Si otro proceso ocupa el puerto, la app muestra un error; libera el
puerto o cambia la variable.

### Datos de la app

La app guarda sus datos en `%APPDATA%\app.afklivedesk.desktop`: puntos y rankings,
medios subidos, reglas, credenciales de Twitch y ajustes del HUD.

### Actualizar la app desde la app

**Actualizaciones**, al pie de la barra lateral, gestiona el ciclo completo sin abrir el navegador:

1. El panel muestra la versión instalada, el canal de esa versión cuando el tag lo
   indica (`canary-*` o `stable-*`) y la cuenta de GitHub que publica, `vxnez`.
2. **Buscar en ambos canales** consulta Estable y Canary. El canal que sigues se
   guarda con el resto de ajustes y solo se puede cambiar a un canal que ya tenga
   una versión publicada. Si la instalación es Canary, el cambio a Estable aparece
   cuando existe un release estable, y al revés.
3. Con una actualización disponible, pulsa **Descargar actualización** del canal:
   el servidor sidecar descarga el instalador de Windows (NSIS `*-setup.exe`, o MSI
   si no hay exe) a la carpeta temporal del sistema, con barra de progreso en
   porcentaje y MB. Si GitHub publica SHA-256, el servidor lo verifica antes de
   habilitar la instalación; si no hay digest, muestra la huella calculada y avisa
   que no se pudo comparar.
4. Al terminar aparece **Instalar y reiniciar**: la app lanza el instalador en modo
   silencioso, se cierra, y el instalador reemplaza los archivos y vuelve a arrancar.

Si abres el panel en un navegador (sin la app de escritorio), la descarga funciona
igual y el panel indica la ruta del instalador para ejecutarlo a mano. El servidor
nunca ejecuta nada por sí solo: solo la app de escritorio lanza el instalador, y
solo acepta archivos `afklivedesk*` descargados en la carpeta temporal.

Al arrancar la app, si el canal elegido tiene una actualización disponible, aparece
un aviso flotante con la versión actual y la nueva: **Actualizar ahora** descarga e
inicia el instalador, **Ver detalles** abre este panel y **Más tarde** lo descarta
hasta la próxima sesión. Si no hay novedad o la comprobación falla, no se muestra nada.

## 3. TikTok LIVE

Pulsa el icono de TikTok en la barra superior, escribe el usuario o la URL del LIVE y pulsa
**Conectar**. El mismo dato sigue disponible en **Configuración → Cuentas → TikTok**, donde **Guardar y conectar** lo guarda al abrir la conexión. El panel **Conexiones** muestra el estado y permite conectar o desconectar cada plataforma. La conexión es de solo lectura: se
reciben chat, regalos, likes, follows, shares, entradas, suscripciones,
preguntas, espectadores y fin de stream.

TikTok no ofrece en este proyecto un transporte autorizado para escribir chat,
así que **no se envían mensajes a TikTok**. El compositor del Multichat muestra
TikTok deshabilitado y solo permite enviar cuando el destino es Twitch.

La sección **Alertas y eventos** de Multichat usa solo **Reglas unificadas**: listar, crear, activar, editar, probar y eliminar sobre `/api/multichat/rules`; el botón **Probar** simula un evento local con `/api/multichat/simulate`, muestra el resultado en la propia tarjeta y reproduce la demo de esa regla: el TTS con el texto ya renderizado y el sonido de entrada o de la acción. La API legacy `/api/rules` se conserva por compatibilidad para integraciones existentes.

## 4. Twitch

### 4.1 Crear la aplicación

1. Entra en <https://dev.twitch.tv/console/apps> y crea una aplicación.
2. En **OAuth Redirect URLs** escribe `https://localhost:8080/callback` y pulsa
   **Agregar**. El flujo Device Code no redirige, pero la consola exige una URL
   HTTPS para guardar la aplicación; puede ser un valor de relleno.
3. Elige una categoría (por ejemplo, **Herramientas de streaming**).
4. Tipo de cliente: **Público** (sin secreto). No uses **Confidencial**: ese tipo
   exige un secreto que esta app no solicita.
5. Copia el **Client ID** en **Configuración → Cuentas → Twitch**.
6. El canal es opcional. Si se deja vacío se usa el canal de la cuenta que
   autoriza la app. La tarjeta de Twitch del panel **Conexiones** permite escribir ese canal
   y conectar sin abrir Configuración.
7. Pulsa **Guardar**, después **Autorizar cuenta**.

La autorización usa el flujo **Device Code** de OAuth 2.0: la app muestra un
código, abre Twitch en el navegador y espera a que el usuario confirme. Los
tokens se mantienen en el almacén de secretos del servidor y nunca
se envían al navegador embebido ni se escriben en los logs.

Scopes solicitados:

- `user:read:chat`
- `user:write:chat`
- `user:bot`
- `channel:bot`
- `bits:read`
- `channel:read:subscriptions`
- `moderator:read:followers`

Suscripciones EventSub que usa el cliente:

- `channel.chat.message`
- `channel.follow`
- `channel.subscribe`
- `channel.subscription.gift`
- `channel.subscription.message`
- `channel.cheer`
- `channel.raid`
- `stream.online`
- `stream.offline`

Los mensajes de Twitch se envían por Helix (`POST /helix/chat/messages`) solo a
la cuenta seleccionada de forma explícita en el compositor. La app **nunca**
envía el mismo mensaje a TikTok y Twitch a la vez.

Si Twitch no está configurado, la sección de estado muestra el error
`Falta el Client ID de Twitch en Configuración.`; TikTok y OBS siguen
funcionando de forma independiente.

## 5. Multichat

La sección **Multichat** mezcla los eventos de TikTok y Twitch en una sola línea
temporal:

- Etiqueta de plataforma, badges, color de usuario, avatar y emotes.
- Los mensajes de TikTok hechos solo de emotes aparecen como mensajes normales en
  Multichat, en Inicio y en el HUD flotante. No tienen texto, así que el TTS no los lee.
- Filtros por plataforma (Todo/TikTok/Twitch/Kick/YouTube) y por tipo (Todo, Mensajes,
  Regalos, Follows, Subs, Especiales), con el conteo de cada tipo.
- Búsqueda por usuario o texto, pausa de la vista, salto al siguiente evento,
  limpieza de la vista y borrado solo de los eventos de prueba.
- Desde Multichat se puede lanzar la prueba continua y, mientras corre, saltar
  el audio TTS, vaciar la cola o silenciar la lectura.
- Historial en memoria configurable (100–5000 eventos; 1000 por defecto).
- Deduplicación por identificador de plataforma y orden por marca de tiempo.
- Los mensajes eliminados, la moderación y los eventos especiales se muestran
  como eventos del sistema.

La identidad interna es `(platform, source id)`, no el nombre visible. Un mismo
nombre en TikTok y Twitch son dos usuarios distintos.

## 6. Alertas, sonidos y TTS

La sección **Alertas y eventos** muestra la cola de lectura, las plantillas y el
formulario de reglas en una sola vista. Las plantillas instalan una regla lista:
leer el chat, agradecer un follow, alertar un regalo, saludar una entrada a
TikTok, agradecer un compartido, likes, una suscripción o bits. **Saltar**,
**Vaciar cola** y **Silenciar** siguen en la barra superior. Los filtros
anti-spam y el soundboard quedan plegados.

El TTS lee un emoji normal como una palabra corta. Omite el spam de emojis, las
rachas largas y los patrones repetidos. Los nombres con letras decorativas se
normalizan a alfabeto legible. Las palabras restringidas no se leen, aunque el
mensaje siga visible en el chat.

Con **Leer solo comentarios en español**, el TTS omite los comentarios claramente en
inglés. Palabras que el chat en español usa a diario («he llegado», «has ganado»,
«denle like», «chat ayuda») no bastan por sí solas para omitir un comentario.

La sección **Alertas y eventos** permite crear reglas unificadas con:

- Plataforma: Twitch, TikTok o ambas. El motor unificado evalúa eventos de las
  dos plataformas y conserva las reglas TikTok originales.
- Tipo: mensaje, regalo, subs regaladas, bits, follow, suscripción, resub, raid,
  like, share, entrada o pregunta.
- Palabra clave, cantidad mínima, enfriamiento global y por usuario.
- Acción: sonido, TTS, cambio de escena OBS, control de OBS, contador o webhook. Si la acción
  es sonido, el valor se elige con **Seleccionar archivo**, que abre la
  Biblioteca, y se omite la sección de audio previo.
- En las demás acciones, sonido de entrada opcional por regla, reproducido
  completo antes de las acciones y del TTS. **Seleccionar archivo** abre la
  Biblioteca para elegir un sonido guardado; también se puede escribir una ruta
  o URL, subir un archivo o pulsar **Escuchar sonido**.

La app de escritorio abre, junto al panel, un reproductor oculto (WebView2) que
recibe los eventos y las acciones; el panel solo muestra el estado de la cola.
El audio no sale de ese WebView2: un hilo nativo de Rust reproduce el TTS de
Piper y los sonidos del soundboard por WASAPI desde el propio proceso
**AFK Live Desk.exe**. Así Windows Volume Mixer muestra `AFK Live Desk`
(y no `msedgewebview2.exe`) y OBS puede capturarlo de forma aislada. El
reproductor oculto también se conecta a `/ws/multichat` para recibir las
acciones de TikTok, Twitch, Kick y YouTube, además del `/ws` original que sigue
entregando las acciones TikTok. OBS puede cargar el mismo
reproductor o el overlay de alertas. En `bun run dev` el propio panel reproduce
el TTS: usa Piper si la regla tiene una voz `piper:...`, o la voz del sistema si
no la tiene.

En la app de escritorio las voces del sistema no se reproducen: solo se enrutan
al reproductor nativo las voces Piper y el soundboard. Para que una regla suene
dentro de `AFK Live Desk.exe`, elige una voz `piper:...`. El reproductor
nativo acepta WAV, MP3 y OGG; los sonidos del soundboard y el TTS de Piper usan
esos formatos.

Los medios se guardan en la carpeta de datos de la app. Las URLs aceptadas son
`/media/...` o `http(s)://...`.

El TTS ofrece las voces instaladas en Windows y las voces locales de Piper. La
app incluye el modelo `es_MX-claude-high`. Para añadir otra voz Piper, copia su
`.onnx` y `.onnx.json` en la carpeta `voices` de los datos de la app y pulsa
**Actualizar voces** en el constructor. Piper no usa el tono (`pitch`); ese
control solo afecta a las voces del sistema.

En la configuración de alertas puedes elegir el idioma de las mismas
(`es-MX` o `en`); los nombres de regalo se traducen antes de evaluar las reglas.
La opción **Solo comentarios en español** evita que el TTS lea comentarios
mayormente en inglés, pero permite mensajes en español con palabras o expresiones
en inglés. Ambos ajustes se guardan con `PUT /api/multichat/settings/alerts`.

## 7. OBS Studio

Hay **dos rutas oficiales** para meter el audio de las alertas y el TTS en OBS. Las
dos funcionan sin software extra: elige la que te convenga.

### 7.1 Las dos rutas de audio en OBS

#### Ruta A — Browser Source (cero software adicional)

El reproductor de audio (`/app/audio-player.html`) es una página normal
que reproduce los sonidos y el TTS de las reglas.

1. En OBS, pulsa **+** en **Fuentes** y elige **Navegador**.
2. En **URL**, pega la URL del **Reproductor de audio** que aparece en
   **Configuración → Audio → Fuentes para OBS** del panel (por ejemplo
   `http://127.0.0.1:8080/app/audio-player.html`).
3. En **Controlar audio mediante OBS**, activa la casilla.
4. Acepta. El audio lo reproduce el propio navegador de OBS y entra en OBS como
   una fuente normal, sin capturar nada de Windows.

Ventajas: no instala nada y el audio ya entra mezclado en OBS. Inconveniente: el
audio sale por el dispositivo de Windows que usa OBS, así que **no** puedes
mandarlo a otra tarjeta o cable virtual.

#### Ruta B — Dispositivo de salida propio en la app nativa (100 % Rust)

El reproductor nativo de **AFK Live Desk.exe** reproduce por WASAPI, y su
dispositivo de salida se elige desde la propia app.

1. Instala [VB-Audio Virtual Cable](https://vb-audio.com/Cable/) (una sola vez) y
   ten sus altavoces o auriculares como salida normal de Windows.
2. En **Configuración → Audio → Salida de la app de escritorio**,
   elige **CABLE Input** (o cualquier otra salida: auriculares, otro cable, etc.).
3. En OBS, pulsa **+** en **Fuentes** y elige **Captura de audio de aplicación**
   o, mejor, un **Entrada de audio** apuntando a **CABLE Output** (la salida del
   cable virtual).
4. Acepta. Todo lo que suene en la app entra en OBS por esa entrada.

Ventajas: el audio va **directo** a OBS, sin pasar por el mezclador de Windows y
sin capturar la ventana de la app; la ruta es 100 % nativa de Rust. Inconveniente:
requiere el cable virtual (gratuito) y una entrada de audio en OBS.

En ambas rutas la app de escritorio es la que produce el sonido: no hace falta
tener la ventana del panel visible.

### 7.2 Elegir el dispositivo de salida de la app nativa

En **Configuración → Audio → Salida de la app de escritorio** puedes:

- **Ver la lista de salidas.** La primera entrada es siempre **Predeterminado del
  sistema**; las demás son las salidas de audio que expone Windows (auriculares,
  `CABLE Input`, etc.).
- **Actualizar dispositivos** si conectaste un cable virtual o un auricular
  después de abrir la app.
- **Probar salida**, que reproduce un tono corto por la salida elegida para
  confirmar que suene donde quieres.

El dispositivo se guarda en la configuración de la app, así que
**AFK Live Desk.exe** lo recupera al arrancar. Si el dispositivo desaparece
(lo desconectas o Windows lo renombra), la app **vuelve al predeterminado del
sistema** en lugar de quedarse muda, y te lo indica en el panel.

Estos controles solo aparecen en la app de escritorio. Ahí mismo, **Reproducir el
audio en esta pestaña** cambia la salida nativa por la reproducción de la ventana. En un navegador el audio lo
reproduce el propio navegador, así que no hay dispositivo que elegir: ahí usa la
**Ruta A**.

### 7.3 Integraciones de OBS

Además de las rutas de audio, hay dos integraciones independientes:

1. **Overlays por navegador**: las URLs clásicas de chat, alertas, objetivo,
   ranking, temporizador y HUD siguen funcionando como Browser Source. Están disponibles
   en **OBS Studio**, eligiendo cada overlay, y en la documentación de overlays.
   El inspector lateral usa las pestañas **Contenido** y **Estilo**. El
   overlay de alertas conecta solo al streamer real que el servidor está
   observando (los eventos falsos del demo solo llegan con `?demo=1` o
   `?username=demo`). Los botones **Saltar alerta** y **Saltar todas**, en la
   vista Alertas y en la barra de la vista previa OBS, envían
   `POST /api/overlays/alerts/control` y el servidor lo transmite por
   `/ws/multichat` a todas las instancias abiertas del overlay, incluida la
   browser source de OBS.

   Además, **Chat**, **Alertas**, **Objetivo** y **Ranking** tienen el
   interruptor **Feed multichat (sin sesión)** (activado por defecto), que hace
   que la URL —vista previa y Browser Source— use el feed unificado
   `/ws/multichat` (`?multichat=1`) en lugar de la sesión de TikTok: reciben en
   vivo los eventos multichat reales y las pruebas, sin necesidad de sesión
   abierta.

   La tarjeta **Vista previa del overlay** también ofrece **Iniciar prueba
   continua**: envía eventos simulados de TikTok, Twitch, Kick y YouTube con
   usuarios y mensajes realistas, regalos, follows, shares, suscripciones y
   ráfagas de likes. Puedes elegir el ritmo (**Lento ~3s**, **Normal ~1.5s** o
   **Rápido ~0.7s**) y detenerlo en cualquier momento; el indicador **EN VIVO**
   muestra cuántos eventos se han enviado. La prueba se detiene al cerrar o
   recargar el dashboard. Los botones individuales **Enviar evento de prueba**
   y la **prueba continua** recorren ahora el
   **pipeline real** de multichat aunque no haya ninguna sesión ni conexión
   activa: disparan las Reglas Unificadas (sonidos del soundboard, TTS Piper,
   acciones de OBS), suman puntos de ranking, avanzan contadores. Se reflejan en tiempo real en la vista previa y en cualquier
   Browser Source, porque viajan por `/ws/multichat`. Para un preview aislado
   (sin efectos ni historial) la API acepta `live: false`, y el botón Probar de
   cada regla siempre simula en privado.

   Los botones **Copiar URL** y **Abrir en navegador** entregan la URL limpia.

2. **Control por WebSocket v5**: en **OBS Studio → Acciones de reglas con OBS**, activa el control,
   usa `ws://127.0.0.1:4455` (o la URL configurada en OBS) y la contraseña de
   OBS si existe. Esta conexión no hace falta para las browser sources. Sirve
   para que las reglas unificadas usen `obsScene` o muestren y oculten fuentes.

La contraseña de OBS se guarda cifrada y no se muestra de vuelta. Sin conexión
WebSocket, los overlays siguen funcionando en el navegador de OBS.

En **OBS Studio**, elige Chat, Alertas, Objetivo, Ranking, Temporizador, HUD o Escena completa.
La vista previa queda visible mientras editas. Cada overlay tiene sus propias
opciones de URL y su propia apariencia. Desde ahí puedes copiar la URL, abrirla
en el navegador o personalizar ese overlay.

### 7.4 Capturar solo el audio de la app (sin audio de escritorio)

El TTS de Piper y el soundboard se reproducen desde **AFK Live Desk.exe**
por WASAPI. Para que OBS reciba únicamente esos sonidos y no el audio del
sistema, usa una fuente de **Captura de audio de aplicación**:

1. En OBS, pulsa **+** en **Fuentes** y elige
   **Captura de audio de aplicación (BETA)**.
2. En **Propiedades → Aplicación**, selecciona **AFK Live Desk** (la lista
   muestra el nombre de la ventana; corresponde al ejecutable
   `AFK Live Desk.exe`). No selecciones `msedgewebview2.exe` ni
   **Captura de audio del escritorio**.
3. Acepta. En el **Mezclador de audio** debe aparecer una fuente llamada
   **AFK Live Desk**; sube su volumen y silencia **Escritorio** si lo usas
   para otras cosas.
4. Reproduce una regla de prueba o un pad del soundboard. La barra de la fuente
   **AFK Live Desk** debe moverse aunque el audio de escritorio esté
   silenciado.

Si la app no aparece en la lista, reproduce primero un sonido (o una regla con
voz Piper), vuelve a abrir **Propiedades** y refresca la lista. La sesión de
WASAPI se crea en el primer sonido y se mantiene mientras la app esté abierta.
OBS captura el proceso, así que la ventana del panel puede estar minimizada.

## 8. Puntos y ranking

- El servidor acumula puntos por mensaje, likes, monedas, follow, share,
  suscripción y entrada, con cooldowns. El overlay de ranking puede mostrarlos.
  Los datos se guardan en `points/<usuario>.json` dentro de
  la carpeta de datos. El detalle está en [points.md](./points.md).
- Twitch todavía **no acumula puntos** en esta versión; no se inventan métricas
  ni se mezclan identidades por nombre.
- La interfaz abre con el tema Graphite · Oscura. **Configuración → Interfaz → Tema**
  ofrece 12 temas, seis familias en versión clara y oscura, cada uno con una muestra. El tema se guarda en
  este equipo y no cambia la apariencia neutra de vidrio de los overlays ni del
  HUD. Se aplica antes del primer pintado, con respaldo oscuro si el
  almacenamiento no se puede leer, para evitar el
  destello de tema inicial.
- El vidrio usa un solo `backdrop-filter` por nivel en superficies de nivel 1,
  sin filtros apilados; las animaciones de shimmer y pulso usan solo
  `transform`/`opacity` en pseudo-elementos del compositor.
- El HUD recibe eventos Tauri dirigidos a su ventana, agrupa el guardado de
  geometría con 300 ms de debounce en un único hilo y lo vuelca al ocultar,
  cerrar o salir. Los atajos globales del soundboard se gestionan en un solo
  worker.
- Los estáticos grandes `.html`, `.css` y `.js` (1 KiB o más) incluyen `ETag`
  y `Last-Modified`, responden `304` a peticiones condicionales y negocian
  `br`/`gzip` con `Vary: Accept-Encoding` conservando la CSP y las cabeceras
  de seguridad. Los archivos subidos de `/media` mantienen su caché
  `immutable` y no se recomprimen.
- Las URLs de OBS siguen siendo canónicas y fijas: los cambios de apariencia se
  aplican en el documento sin recargar el iframe ni añadir parámetros `ov_*`.
  Los overlays y el HUD usan la superficie neutra de vidrio.
- En Tauri v2, `app.security.csp` se mantiene en `null` para no romper el script
  y los estilos inline de la pantalla de carga local ni el `bridge_script`
  inyectado. Las ventanas `main`, `player` y `hud-overlay` conservan el acceso
  loopback `http://127.0.0.1:*/**` y `http://localhost:*/**`; la CSP estática
  del servidor conserva `'unsafe-inline'` porque las páginas lo requieren.
- En Multichat y en el selector de regalos, los filtros activos se muestran
  como chips que puedes quitar por separado o limpiar en un paso. Los puntos,
  monedas, likes y conteos grandes usan separadores de miles según `es-MX`.
- Si no se puede guardar la apariencia de OBS, el aviso incluye el motivo
  devuelto por el servidor; el servidor registra el error de escritura con la
  ruta de ajustes para facilitar el diagnóstico.

## 9. Persistencia y seguridad

Carpeta de datos: `%APPDATA%\app.afklivedesk.desktop`.

- Ajustes de Multichat: `multichat/settings.json` (cuentas, chat, OBS y
  preferencias).
- Reglas unificadas: `multichat/rules.json`.
- Contadores, soundboard, rueda y medios: `multichat/`, `media/`, `points/`,
  `rules.json`.
- Tokens de Twitch y contraseña de OBS: el servidor
  los guarda en su `SecretStorage`; sin almacén cifrado configurado (el caso actual
  del sidecar) viven solo en memoria y hay que re-autorizar tras cada arranque.

El sidecar Rust lanza `afklivedesk-server.exe` con `--data-dir` apuntando a esa
carpeta. La UI corre en el WebView2 del shell, sin acceso directo al sistema de
archivos. Las rutas `/api` y `/ws` validan Host/Origin y el token opcional. Los
tokens no se registran en logs ni se devuelven por la API.

Los medios importados se guardan en la carpeta `media` del directorio de datos (`~/.afklivedesk/media` en el servidor de desarrollo, `%APPDATA%\app.afklivedesk.desktop\media` en la app de escritorio). La vista **Biblioteca** separa **Sonidos**, **Imágenes** y **Videos**: cada sección indica de dónde obtenerlos (MyInstants, Openverse o Wikimedia Commons), permite buscarlos y muestra lo ya guardado. La carpeta de destino aparece bajo la barra de herramientas y **Abrir carpeta** la abre en el explorador. **Ver** muestra la imagen o el vídeo en la misma página; **Fuente** abre la página de origen. Renombrar un elemento también renombra el archivo en esa carpeta. En una regla con acción de sonido, **Seleccionar archivo** abre la Biblioteca y el sonido elegido queda como valor de la acción. En las demás acciones, el sonido de entrada sigue admitiendo una ruta o URL, subir un archivo y **Escuchar sonido**. Cuando el servidor corre sin `--data-dir` indica que no hay carpeta disponible.

## 10. Desarrollo, pruebas y compilación

Desde la raíz del repositorio, con Bun instalado:

```sh
bun install
bun run --filter @afklivedesk/client build
bun run dev                 # servidor + panel clásico en 127.0.0.1:8080
bun run tauri:dev           # app Tauri en modo desarrollo (sidecar en 127.0.0.1:8090)
bun run test                # suite de pruebas
bun run typecheck           # typecheck de todos los paquetes
bun run tauri:sidecars      # prepara los binarios sidecar (servidor + afklivedesk-native)
bun run tauri:build         # instalador NSIS + MSI
```

El instalador se escribe en
`apps/tauri-desktop/src-tauri/target/release/bundle/nsis/` (y el MSI en
`../bundle/msi/`). La compilación de Windows se puede ejecutar desde Windows; no
requiere firma para probarla. `tauri:sidecars` compila el servidor con
`bun build --compile` y `afklivedesk-native` con cargo, y los copia a
`apps/tauri-desktop/src-tauri/binaries/` con el sufijo del objetivo.

## 11. Limitaciones conocidas

- **Sin credenciales reales de Twitch en este entorno.** OAuth Device Code,
  EventSub y Helix están implementados y cubiertos con pruebas simuladas, pero
  no se ha podido validar una cuenta real. Hay que probarlo con un Client ID
  propio antes de confiar en el envío de chat en producción.
- **OBS WebSocket** está probado con un servidor simulado; no se ha conectado a
  una instalación real de OBS en este entorno.
- **TikTok es de solo lectura.** No hay envío de chat a TikTok.
- **Las reglas unificadas evalúan eventos compatibles de las plataformas conectadas.**
  La API legacy `/api/rules` sigue disponible para integraciones existentes.
- **Twitch no acumula puntos** ni se mezcla con el ranking de TikTok.
- El historial del Multichat vive en memoria y se limita al tamaño configurado;
  al cerrar la app se pierde (los puntos y reglas sí persisten).
- El instalador no está firmado; SmartScreen puede avisar.
- TikTok usa un protocolo web privado no oficial y puede cambiar sin aviso.

## 12. Solución de problemas

| Problema                                 | Comprobación                                                                                                                                                                                                                                        |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| La app no abre o muestra error de puerto | Cierra otro proceso en `127.0.0.1:8090` o ajusta `AFKLIVEDESK_DESKTOP_PORT`.                                                                                                                                                                        |
| Twitch no conecta                        | Comprueba el Client ID, que la app sea Public, que el canal exista y que hayas completado la autorización.                                                                                                                                          |
| Twitch no envía mensajes                 | La cuenta debe tener los scopes `user:write:chat` y `user:bot`/`channel:bot`; el destino debe ser Twitch.                                                                                                                                           |
| OBS no conecta                           | Activa WebSocket v5 en OBS, usa el puerto 4455 y la contraseña correcta.                                                                                                                                                                            |
| No se oyen alertas                       | Revisa el volumen del reproductor y que la regla esté activa; la ventana de la app debe estar abierta (o el reproductor de audio en OBS) . En la app de escritorio usa una voz `piper:...`: las voces del sistema no se reproducen de forma nativa. |
| OBS no captura el audio de la app        | Agrega **Captura de audio de aplicación (BETA)**, elige **AFK Live Desk** y reproduce un sonido para que Windows registre la sesión. No uses **Captura de audio del escritorio** ni `msedgewebview2.exe`.                                           |
| No aparecen los puntos antiguos          | Comprueba que la app usa `%APPDATA%\app.afklivedesk.desktop`; copia `points/` desde `%APPDATA%\afklivedesk` si vienes de una versión anterior.                                                                                                      |
| Desinstalar                              | Usa **Configuración de Windows → Aplicaciones** o el desinstalador del menú Inicio. Los datos de `%APPDATA%\app.afklivedesk.desktop` se conservan; bórralos manualmente si quieres empezar de cero.                                                 |
