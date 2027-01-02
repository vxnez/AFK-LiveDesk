# Aplicación de escritorio

La aplicación para Windows abre el panel en su propia ventana y ejecuta en segundo plano el servidor local que
alimenta los overlays, las reglas y el audio.

## Requisitos

- Windows 10 u 11 de 64 bits con Microsoft Edge WebView2. El instalador lo descarga si falta.
- OBS Studio para usar los overlays. Las reglas que controlan OBS necesitan OBS 28 o posterior.
- No hace falta instalar Node, Bun ni otras herramientas.

## Instalación

1. Abre la [última versión estable](https://github.com/vxnez/AFK-LiveDesk/releases/latest) y descarga el archivo
   `*-setup.exe`. El `.msi` es una alternativa para instalaciones administradas.
2. Ejecuta el instalador y sigue los pasos.
3. Si Windows SmartScreen te avisa, pulsa **Más información** y luego **Ejecutar de todas formas**. Los
   instaladores no tienen firma de código.

Cada versión incluye un archivo `SHA256SUMS.txt` para comprobar la descarga con
`Get-FileHash <archivo>` en PowerShell.

## Ventana y bandeja del sistema

Cerrar la ventana con la X o con Alt+F4 la oculta en la bandeja. Los overlays, el audio y los atajos siguen
funcionando. Volver a abrir el acceso directo recupera la misma ventana.

El menú del icono de la bandeja ofrece **Abrir panel**, **Recargar atajos**, **Mostrar/Ocultar HUD** y **Salir**.
Usa **Salir** para cerrar la aplicación por completo.

## Actualizaciones

**Actualizaciones**, al pie de la barra lateral, muestra la versión instalada y compara dos canales:

- **Estable**: versiones revisadas, recomendadas para transmitir a diario.
- **Canary**: novedades anticipadas que pueden incluir cambios en prueba.

1. Pulsa **Buscar en ambos canales**.
2. Si hay una versión nueva, pulsa **Descargar actualización**. La aplicación comprueba la huella SHA-256 cuando
   GitHub la publica.
3. Pulsa **Instalar ahora**. Se abre el instalador; sigue sus pasos para terminar.

Solo puedes cambiar a un canal que ya tenga una versión publicada. Al abrir la aplicación, un aviso ofrece
**Actualizar ahora**, **Ver detalles** o **Más tarde** cuando hay novedades en tu canal.

## HUD flotante

El HUD es una ventana pequeña que queda sobre tus otras aplicaciones y muestra espectadores, likes, chat y eventos.
Se configura en **HUD Flotante**.

![Configuración del HUD flotante](../images/hud.png)

- **Posición y tamaño.** Arrastra la ventana en la vista previa, tira de su esquina o elige una esquina de la
  pantalla.
- **Contenido visible.** Plataformas en vivo, espectadores, likes, mensajes, regalos, follows, suscripciones,
  compartidos y eventos especiales.
- **Comportamiento.** Mostrar al minimizar, mantener siempre encima, dejar pasar los clics y ajustar la opacidad.
- **Diseño del HUD** abre su estilo en **OBS Studio**.
- **Aplicar cambios** guarda la configuración y la envía al HUD abierto.
- **Más** contiene **Refrescar HUD**, **Reiniciar HUD** y **Restaurar predeterminados**.
- **Opciones avanzadas** guarda las coordenadas exactas y el editor de código.

Consulta los detalles en [HUD](./overlays.md#hud).

## Transmitir a TikTok LIVE por RTMP

**RTMP TikTok** envía la señal de OBS a TikTok mediante un relé local. Es la única función que necesita tu sesión
de TikTok, y la usa para crear, actualizar, pausar y cerrar tu propio directo. Tu cuenta debe tener acceso a LIVE.

El asistente tiene cuatro pasos:

1. **Cuenta.** Inicia sesión con **QR**, importa la sesión de **LIVE Studio**, usa el **Navegador** integrado o
   indica la ruta de un `cookies.json`. Después pulsa **Verificar cuenta**. La aplicación guarda la ruta del
   archivo, no su contenido.
2. **Requisitos.** Comprueba la sesión, el SDK de firma, ffmpeg y la elegibilidad de la cuenta.
   **Actualizar SDK** descarga de nuevo el componente de TikTok. **Seguridad de la cuenta → Consultar** muestra
   las infracciones que informa TikTok; las apelaciones se hacen en TikTok.
3. **Directo.** El título y la categoría son obligatorios. También puedes elegir juego, región, restricción de
   edad, repetición y **Doble formato (horizontal + vertical)** si TikTok lo permite en tu cuenta.
4. **Emitir.** Revisa el resumen y pulsa **Iniciar transmisión**.

Configura en OBS una salida personalizada con H.264 y AAC. El relé reenvía la señal sin recodificarla.

| Señal | Servidor | Clave |
| --- | --- | --- |
| Horizontal | `rtmp://127.0.0.1:19350/live` | `landscape` |
| Vertical | `rtmp://127.0.0.1:19351/live` | `portrait` |

Copia los valores exactos de **Relés RTMP locales**. Las claves reales de TikTok permanecen en memoria.

- **Pausar** mantiene abierta la sala en TikTok y detiene los relés. Al reanudar se usan las mismas claves. Si
  TikTok no dio los datos necesarios, la pausa queda desactivada. Cerrar la aplicación termina una sesión en pausa.
- **Detener** cierra los relés y la sala, y comprueba que se haya cerrado. Si no puede confirmarlo, termina el LIVE
  desde TikTok LIVE Studio.
- Si TikTok no concede la señal vertical, el directo continúa solo en horizontal.

**ffmpeg.** El instalador incluye una versión ligera de ffmpeg que solo reenvía el video (FLV por RTMP y RTMPS)
sin recodificarlo. La aplicación busca primero el ejecutable incluido, luego `AFKLIVEDESK_FFMPEG_PATH`, el `PATH` y
ubicaciones habituales. Si no encuentra uno válido, asigna a esa variable la ruta completa de `ffmpeg.exe` y
reinicia la aplicación.

## Datos y desinstalación

Los ajustes, reglas, puntos y archivos se guardan en `%APPDATA%\app.afklivedesk.desktop`. Puedes exportarlos desde
**Configuración → Datos**.

Para desinstalar, usa **Configuración de Windows → Aplicaciones**. Esa carpeta de datos se conserva; bórrala a mano
si quieres empezar de cero.

## Puerto local

La aplicación usa `http://127.0.0.1:8090`. Si otro programa ocupa ese puerto, ciérralo o define la variable de
entorno `AFKLIVEDESK_DESKTOP_PORT`.

## Compilar desde el código

```sh
bun install
bun run tauri:dev        # modo desarrollo
bun run tauri:sidecars   # compila el servidor y el motor nativo
bun run tauri:build      # genera .exe y .msi en target/release/bundle/
```

Más detalles en [apps/tauri-desktop](../../apps/tauri-desktop/README.md).
