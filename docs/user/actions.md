# Actions

Actions are rules for your stream. "When someone sends a Rose, play a sound and say thanks."
You make them on the **Alertas y eventos** page (`/multichat.html#alertas`), and the **audio player** plays
their sounds and speech.

The page is linked from the sidebar. Open it with `?token=` if the server runs with `--token`, the same as the
dashboard.

## 1. Set up the audio player

The desktop app plays sounds and speech itself. With the command-line server, copy the **Reproductor de audio** URL
from the **Configuración** page, in the **Audio** tab under **Fuentes para OBS** (`/multichat.html#config`). Add it to
OBS as a **Browser Source** and tick **Control audio via OBS**. The player shows nothing and plays actions one at a time, in the order they fired.

The TTS controls on the dashboard skip what's playing or clear the queue.

## 2. Create an action

Click **Nueva regla**. Give the rule a name, choose the platform and the event that triggers it, pick what it
does, and click **Guardar regla**.

### Start from a template

The **Plantillas** buttons install a ready-made speech rule: read chat aloud, thank a follow, announce a gift,
greet a TikTok join, and thank shares, likes, subscriptions or bits.

### Triggers and conditions

The events on offer depend on the platform, for example chat messages, gifts, bits, follows, subscriptions,
raids, likes, shares and joins. Depending on the event you can require a keyword, a minimum amount or specific
gifts. **Roles permitidos** limits who may trigger the rule.

### Steps

- **Sonido.** Plays a sound. **Seleccionar archivo** opens the library, where you can pick a saved sound or
  search [MyInstants](https://www.myinstants.com). Imported sounds are copied to your library.
- **Voz (TTS).** Reads text aloud. Insert variables with the buttons, choose a voice, speed and volume, and try
  it with **Escuchar prueba**.
- **Cambiar escena OBS** and **Control de OBS.** Switch scenes or show and hide sources through the OBS
  WebSocket connection.
- **Contador.** Adds to, subtracts from, sets or resets a counter kept by the server. Read it with `{count:key}`.
- **Webhook.** Sends an HTTP `POST` to the address you enter, with the rule name and event ID. The request comes
  from the computer running afklivedesk, so LAN addresses work. It times out after 5 seconds and isn't retried.

Other actions can play an intro sound first. Image and video steps saved by older versions are dropped when the
rules load; the rest of each rule is kept.

### Placeholders

Placeholders such as `{nickname}`, `{message}`, `{giftName}` and `{count}` are filled in when the rule fires. The
editor offers the ones that fit the chosen event.

### Cooldowns

A global cooldown stops the rule firing again for anyone for that many seconds. A per-viewer cooldown stops the
same viewer triggering it again. Both are optional.

### Turning an action off

Use the switch on the rule's row. Each row also has **Probar**, **Editar** and **Eliminar**.

## 3. Test it

**Probar** simulates the rule privately and plays its sound or speech in the dashboard. The result appears above
the list.

If nothing plays, check that the app is open or that the audio player source is visible in OBS.

## Text-to-speech

Speech depends on the voices and speech engine of the computer that plays it: the desktop app's computer, or the
one running OBS with the command-line server. With the command line, if speech is silent in OBS, open the player in
a normal browser tab, for example
`http://127.0.0.1:8080/app/audio-player.html`. If speech plays in that tab, the
problem is OBS's audio or browser source, not afklivedesk.

## Where rules and uploads are stored

- **Desktop app.** Rules are kept in the app's data folder, and uploaded sounds and media in its `media` folder:
  `~/Library/Application Support/afklivedesk/media` on macOS, and `%APPDATA%\afklivedesk\media` on Windows.
- **Command line.** They're kept in `~/.afklivedesk`, or in the folder you give with `--data-dir <dir>` (or the
  `AFKLIVEDESK_DATA_DIR` environment variable). Uploads and sounds go in its `media` folder. See
  [Run the server](./server.md).

Uploads need a data folder. Without one, the server turns uploads off and the library says so.

The **Biblioteca** page in the sidebar (`/multichat.html#media`) shows the
whole library. Filter by sounds, images or videos, preview, rename and delete files, upload by dropping them on the
page, and see which rules use each one. Renaming also renames the file in the media folder. **Carpeta** opens that
folder. **Explorar** searches MyInstants for sounds, Openverse for images and Wikimedia Commons for videos, and
copies a result into the library. **Usar en una regla** starts a rule with the selected sound.

### Record a sound

On the Biblioteca page, click **Grabar sonido**, then record up to 30 seconds from your microphone. Drag the Start and End
sliders to trim it, play it back, name it and save. It's saved as a WAV file and shows up with your other sounds in
Actions. The first time, the desktop app asks for microphone access. If you said no, turn it on in System Settings
→ Privacy & Security → Microphone (macOS), or Settings → Privacy → Microphone (Windows).

## Limits

- Uploads are up to 25 MB each.
- Images: PNG, JPG, GIF, WebP. Video: MP4, WebM. Sound: MP3, WAV, OGG, M4A. SVG and other types aren't allowed.
- A rule can have up to 10 steps, and the server keeps up to 200 rules.
- A webhook's address is up to 2,048 characters and its body up to 4,000. Each request times out after 5 seconds.
- A step can also use a link to a file on the web (http or https) instead of an upload. The file has to stay
  online for the action to keep working.
