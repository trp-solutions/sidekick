# Sidekick

Desktop tray app that displays a web page and plays API-selected videos on an
ESP32 display. See [firmware setup and wiring](../esp32/README.md).

## Run

Use Node.js 22 or later. From `sidekick/`:

```sh
npm ci
npm start
```

The `allowScripts` entries in `package.json` permit the install scripts needed
by Electron, serialport, FFmpeg, and the Windows installer tooling. If an earlier
install skipped these scripts, run `npm rebuild` before starting the app. When
updating these dependencies with npm 12 or later, review `npm install-scripts ls`
and approve the new versions with `npm install-scripts approve <package>`.

In **Settings**, enter the config endpoint URL. Leave the USB port blank to
select a single connected Espressif device, or enter a port such as `/dev/ttyACM0`
or `COM4`. Connect the ESP's native USB port and sign in through the app window.
API requests and downloads share that login session.

Use firmware 2.0 or newer on an ESP32-S3-DevKitC-1 with 8 MB quad-SPI flash
and 8 MB octal PSRAM (N8R8). Sidekick uploads an animation once; the ESP saves
it in flash and loops it locally. Matching checksums skip downloads, conversion,
and uploads after reconnecting.

Closing the window hides it to the tray. Choose **Quit** to stop the app.

## Config endpoint

Return the page and info URLs, plus any button actions:

```json
{
  "success": true,
  "data": {
    "endpoints": {
      "page": "/pmt/gadget/sidekick/display",
      "info": "/pmt/api/gadget/sidekick",
      "button1Pressed": { "action": "request", "type": "POST", "url": "/pmt/api/gadget/sidekick/toggle" },
      "button1Held": null,
      "button1DoubleClicked": null,
      "button2Pressed": null,
      "button2Held": null,
      "button2DoubleClicked": null,
      "bothButtonsPressed": { "action": "toggleWindow" },
      "bothButtonsHeld": null
    }
  },
  "error": null
}
```

`page` and `info` are required. URLs may be absolute HTTP(S) links or relative
to the config URL. Make the config endpoint accessible before login.
Use **Reconnect**, save Settings, or restart the app to reload the config.

## Buttons and window actions

On the ESP32-S3-DevKitC-1, button 1 connects GPIO4 to GND; button 2 connects
GPIO5 to GND. Use normally
open momentary switches with the current firmware.

- Requests: `{ "action": "request", "type": "GET", "url": "/path" }` (or `POST`).
- Window actions: `{ "action": "toggleWindow" }`, `showWindow`, or `hideWindow`.
- Omit an action or set it to `null` to disable it.

Holds trigger after one second. A configured double-click action suppresses the
single press. When no double-click action is configured, a double click runs the
corresponding press action once. Holds and combined gestures suppress individual
presses. There is no combined double click.

Button requests send no body. After an action finishes, the app fetches fresh info;
the button response body does not control playback. Neither button actions nor
info polling automatically reload the web page.

## Info endpoint

The server chooses the MP4 and optional overlays:

```json
{
  "success": true,
  "serverTime": "2026-09-18T12:00:05.000Z",
  "data": {
    "video": "green-static.mp4",
    "downloadUrl": "/pmt/api/gadget/sidekick/videos/green-static.mp4",
    "checksum": "c37b9fed6f30a8ff19d8850dc4eb9ac18688c5b6d0caea0a2fb89a7d809e4488",
    "overlays": [
      {
        "type": "timer",
        "id": "work-timer",
        "direction": "up",
        "state": "running",
        "anchorTime": "2026-09-18T12:00:00.000Z",
        "valueSeconds": 0,
        "format": "mm:ss",
        "position": "center",
        "fontSize": 24,
        "color": "#FFFFFF",
        "backgroundColor": "#00000080"
      }
    ]
  },
  "error": null
}
```

Use the actual MP4's SHA-256 checksum. Downloads are verified and cached; a cached
video is reused when its checksum matches. Relative download URLs resolve against
the info URL. Sidekick checks the source dimensions before conversion: videos
at least 240 pixels wide and high use 240×240 JPEG frames; smaller sources use
160×160 frames. Both use 10 fps. The ESP draws 240×240 frames directly and
interpolates 160×160 frames to fill the display.
Each animation must fit in 1.42 MiB of compressed frames and at most 1,354 frames
(135.4 seconds). Oversized animations are rejected before uploading; the existing
animation stays available.

Info is fetched roughly every two seconds. A changed animation is uploaded in
CRC-checked, acknowledged chunks to an inactive flash slot. Playback switches only
after the complete upload is verified. Interrupted uploads, API errors, and failed
video conversions preserve the current animation. Logout explicitly selects the
built-in idle animation without deleting the saved one.

Saved playback continues while Sidekick is closed or USB is disconnected, provided
the ESP still has power. On reboot, it resumes the saved animation (or idle if that
was explicitly selected). Buttons still need Sidekick to execute server/window
actions. Text and timer overlays are sent separately when their settings change;
running timers advance on the ESP without USB updates. Overlays remain in RAM
across disconnects and are restored/resynchronized by Sidekick after an ESP reboot.

### Overlays

Omit `overlays` or use `[]` to clear them. For text, use an entry such as:

```json
{ "type": "text", "text": "Working", "position": "center", "fontSize": 24, "color": "#FFFFFF" }
```

Text and timers support `top`, `center`, or `bottom` positioning, font sizes from
8 to 64, and colors in `#RRGGBB` or `#RRGGBBAA` format. `backgroundColor` is optional.

Timers require top-level `serverTime` and an `anchorTime`, both UTC timestamps
ending in `Z`. `valueSeconds` is the value at the anchor. Timers advance locally
between requests; keep the ID, anchor, and value stable during normal polling.

Use `up` or `down`, `running` or `paused`, and `mm:ss` or `hh:mm:ss`.
To pause, send `state: "paused"` with the current value. To resume, send that
value with a new anchor and `state: "running"`.

## Packaging

```sh
npm run dist -- --publish never
```

Build on the target operating system. Packages include FFmpeg and the idle
animation. Linux Debian builds need a project homepage; CI supplies the repository
URL. For local builds without Git remote metadata, add
`-c.extraMetadata.homepage=https://github.com/OWNER/REPOSITORY` with your actual URL.

If you change `esp32/media/colors-idle.mp4`, regenerate the bundled desktop
animation with `npm run build:media` (requires FFmpeg).
