<p align="center">
  <img src="apps/tauri-desktop/src-tauri/icons/128x128.png" width="80" height="80" alt="Icono de AFK Live Desk" />
</p>

<h1 align="center">AFK Live Desk</h1>

<p align="center">
  Chat unificado, overlays para OBS, alertas con voz y transmisión a TikTok LIVE en una sola aplicación para Windows.
</p>

<p align="center">
  <a href="https://github.com/vxnez/AFK-LiveDesk/releases/latest"><strong>Descargar para Windows</strong></a> ·
  <a href="docs/README.md">Documentación</a> ·
  <a href="https://github.com/vxnez/AFK-LiveDesk/releases">Versiones</a> ·
  <a href="LICENSE">Licencia MIT</a>
</p>

![Pantalla de inicio de AFK Live Desk con contadores y mensajes recientes](docs/images/inicio.png)

## Qué es

AFK Live Desk es una aplicación de escritorio para quienes transmiten en una o varias plataformas. Reúne el chat y
los eventos de **TikTok LIVE, Twitch, Kick y YouTube**, reacciona a ellos con sonidos, voz y acciones en OBS, y
genera overlays que se añaden a OBS con una URL.

Todo funciona en tu equipo. La aplicación incluye un servidor local que atiende el panel, las reglas y los overlays,
y guarda tus ajustes y archivos en tu carpeta de usuario.

## Funciones

- **Multichat.** Mensajes y eventos de las cuatro plataformas en una vista, con filtros, búsqueda, pausa y envío de
  mensajes a Twitch.
- **Overlays para OBS.** Chat, alertas, objetivo, ranking, temporizador, HUD y una escena completa. Los cambios de
  contenido y estilo llegan a OBS al instante, sin copiar otra URL.
- **Moderación.** Filtra insultos, contenido sexual, amenazas y spam en comentarios, nombres, emojis y voz.
- **Reglas y voz.** Automatiza sonidos, lectura en voz alta, cambios de escena, contadores y webhooks. Incluye una
  voz local en español de México y filtros contra spam.
- **Soundboard y biblioteca.** Lanza efectos con atajos globales, graba sonidos y busca archivos en fuentes externas.
- **HUD flotante.** Una ventana sobre tus otras aplicaciones con espectadores, chat y eventos.
- **RTMP TikTok.** Un asistente para transmitir a TikTok LIVE desde OBS, en horizontal o en doble formato.
- **Puntos.** Los espectadores de TikTok acumulan puntos que se conservan entre directos.
- **Personalización.** Doce temas para la aplicación, diseños y presets para cada overlay, y respaldos en `.zip`.

## Instalación

Necesitas Windows 10 u 11 de 64 bits. El instalador incluye todo lo necesario.

1. Descarga el instalador `*-setup.exe` (o el `.msi`) de la
   [última versión estable](https://github.com/vxnez/AFK-LiveDesk/releases/latest).
2. Ejecútalo. Si Windows SmartScreen muestra un aviso, pulsa **Más información** y luego
   **Ejecutar de todas formas**. Los instaladores todavía no tienen firma de código.
3. Abre **AFK Live Desk**.

Las siguientes versiones se instalan desde **Actualizaciones**, dentro de la aplicación.

## Primeros pasos

1. Pulsa **Gestionar** en **Inicio**, escribe tu usuario de TikTok y pulsa **Conectar**. Usa `demo` para probar con
   eventos ficticios.
2. Abre **OBS Studio**, elige un overlay, pulsa **Copiar URL** y pégala en una fuente **Navegador** de OBS.
3. En **Alertas y eventos**, pulsa **Nueva regla** y elige una plantilla, por ejemplo **Leer chat con TTS**.
4. En **Multichat**, abre **Más → Probar evento** para comprobar que todo responde.

![Panel de conexiones](docs/images/conexiones.png)

## Recorrido

### Multichat

En pantallas anchas, los regalos, seguidores y suscripciones aparecen en una columna aparte. Desde la barra puedes
filtrar, pausar la vista y controlar la lectura en voz alta.

![Multichat con mensajes y eventos de prueba](docs/images/multichat.png)

### OBS Studio

La vista previa acompaña al editor. **Contenido** define qué se muestra y **Estilo** cómo se ve. Puedes revisar el
resultado en 16:9 y 9:16, y enviar eventos de prueba.

![Escena completa en OBS Studio](docs/images/obs.png)

![Editor de estilo del overlay de chat](docs/images/obs-estilo.png)

### Alertas y eventos

Crea reglas a partir de plantillas o desde cero, con condiciones y tiempos de espera. Las demás pestañas reúnen la
voz, el soundboard y el historial.

![Lista de reglas](docs/images/alertas.png)

![Editor de una regla](docs/images/regla.png)

### HUD flotante

Arrastra la ventana a su lugar, elige qué muestra y decide si aparece al minimizar la aplicación.

![Configuración del HUD flotante](docs/images/hud.png)

### Biblioteca y configuración

![Biblioteca de sonidos](docs/images/biblioteca.png)

![Temas y ajustes de la interfaz](docs/images/configuracion.png)

## Documentación

| Guía | Contenido |
| --- | --- |
| [Aplicación de escritorio](docs/user/desktop.md) | Instalación, actualizaciones, HUD y transmisión RTMP |
| [Panel y multichat](docs/user/multichat.md) | Conexiones, chat, audio en OBS y ajustes |
| [Overlays](docs/user/overlays.md) | Configuración en OBS, estilo y parámetros |
| [Moderación](docs/user/moderation.md) | Filtro de comentarios, nombres y emojis |
| [Reglas, voz y biblioteca](docs/user/actions.md) | Automatizaciones, TTS, soundboard y archivos |
| [Puntos](docs/user/points.md) | Cómo se ganan y cómo administrarlos |
| [Servidor](docs/user/server.md) y [biblioteca de código](docs/user/library.md) | Uso desde la terminal y desde tu propio código |
| [Protocolo](docs/PROTOCOL.md) y [arquitectura](docs/ARCHITECTURE.md) | Referencia técnica |

## Novedades de la versión 3.0

- Interfaz rediseñada, con doce temas y un panel de conexiones disponible en todas las secciones.
- Editor de overlays con diseños, presets y cambios en vivo, y el nuevo overlay **Escena completa**.
- Se retiraron los overlays de acciones, encuestas, ruleta y redes sociales, los avisos de Discord y el editor de
  código de overlays. El HUD conserva su editor de código.
- El sonido de las reglas se reproduce en la aplicación o con el reproductor de audio para OBS. Los pasos de imagen
  y video de reglas antiguas se descartan y el resto de la regla se conserva.
- El protocolo WebSocket pasa a la versión 2. Revisa el [protocolo](docs/PROTOCOL.md) si mantienes una integración.

## Desarrollo

Necesitas [Bun](https://bun.sh) 1.4.3, Rust para la aplicación de escritorio y Node 22 o posterior para las pruebas
en Node.

```sh
bun install
bun run dev              # servidor y panel en http://127.0.0.1:8080
bun run tauri:dev        # aplicación de escritorio en modo desarrollo
bun run tauri:sidecars   # compila los procesos auxiliares
bun run tauri:build      # genera los instaladores en target/release/bundle/
```

| Comando | Uso |
| --- | --- |
| `bun run typecheck` | Comprueba los tipos |
| `bun run test` / `bun run test:node` | Ejecuta las pruebas en Bun y en Node |
| `bun run lint` / `bun run fmt` | Revisa y da formato al código |
| `bun run native:test` | Ejecuta las pruebas del motor nativo |

El motor de voz Piper y su modelo no están en Git. Para tener voz local en desarrollo, colócalos en
`packages/server/vendor/`.

```text
apps/tauri-desktop          Aplicación de escritorio (Tauri v2)
packages/contracts          Esquemas de eventos y del protocolo
packages/core               Conector de TikTok LIVE
packages/server             Servidor local, multichat, reglas, puntos y voz
packages/client             Cliente para navegador y Node
crates/afklivedesk-native   Motor opcional en Rust para voz y ZIP
examples/overlays           Panel y overlays
```

El desarrollo ocurre en la rama `canary` y las versiones estables salen de `main`. Consulta la
[guía de contribución](CONTRIBUTING.md) y la [guía de publicación](docs/operations/release.md).

## Privacidad y seguridad

- El servidor escucha solo en `127.0.0.1`. Exponerlo a la red exige un token.
- El conector que lee TikTok LIVE es de solo lectura y no usa inicio de sesión ni servicios de firma de terceros.
  Solo la función RTMP necesita tu sesión de TikTok para abrir y cerrar tu directo.
- Las claves de transmisión y las credenciales de Twitch y OBS se mantienen en memoria y no se escriben en registros.
- Los datos se guardan en `%APPDATA%\app.afklivedesk.desktop`.

## Limitaciones

- La lectura de TikTok LIVE usa un protocolo no oficial que puede cambiar sin aviso. Revisa las condiciones de uso
  de cada plataforma.
- Una reconexión con TikTok puede perder eventos, y TikTok puede rechazar conexiones desde VPN o centros de datos.
- Solo es posible enviar mensajes a Twitch. La moderación se hace en cada plataforma.

## Licencia

Código bajo [licencia MIT](LICENSE). Las tipografías (SIL Open Font License), los iconos de
[Lucide](examples/overlays/vendor/lucide-LICENSE.txt) (ISC), Piper y los demás componentes de terceros conservan
sus licencias. AFK Live Desk es un proyecto independiente, sin afiliación con TikTok, Twitch, Kick, YouTube ni OBS.
