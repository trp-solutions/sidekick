# ESP32 display firmware

Firmware for the **ESP32-S3-DevKitC-1** with a Waveshare 1.28-inch Touch LCD
(240×240 GC9A01) and two buttons. JPEG video frames are checked individually:
160×160 frames are interpolated to fill the display, while 240×240 frames are
drawn directly. Touch input is not configured.
It receives video frames from [Sidekick](../sidekick/README.md) over native
USB and sends button events back. A verified animation is stored in flash and loops independently of Sidekick.
On boot the ESP resumes the saved animation; the built-in colors animation is
used when no animation is saved or idle was explicitly selected.

Firmware 2.0 targets 8 MB quad-SPI flash and 8 MB octal PSRAM (N8R8 boards).
PSRAM is required for independent USB, saved-frame, and overlay buffers;
the SPI DMA display buffers remain in internal RAM. The animation partition layout uses the first
4 MB of flash. Octal-flash WROOM-2 variants need a matching board configuration.

Run the commands below from `esp32/`.

## Build and flash

Install PlatformIO, then build:

```sh
python3 -m pip install platformio==6.1.19
pio run
```

Connect the board and close Sidekick or any serial monitor before flashing:

```sh
pio run --target upload
```

If needed, add `--upload-port /dev/ttyACM0` with your board's port.
Use the board's **native USB port** (labelled USB, not USB-to-UART) for
Sidekick video and button input. GPIO19/20 are reserved for native USB.
If the board is not detected for the first flash, hold **BOOT**, press and
release **RESET**, then release **BOOT** and retry the upload.

When switching from the C5, move the buttons from GPIO23/24 to GPIO4/5.
The display connections stay the same. Reconfigure CLion in a fresh CMake
build directory so it selects the S3 Xtensa toolchain.

## Display wiring

The firmware uses these SPI display connections:

| Display pin | ESP32-S3 pin |
| --- | --- |
| MOSI / SDA / DIN | GPIO7 |
| SCLK / SCL / CLK | GPIO6 |
| CS | GPIO10 |
| DC / A0 | GPIO8 |
| RST / RES | GPIO9 |
| BL / BLK (backlight control) | GPIO1 |
| GND | GND |

GPIO numbers refer to the board labels, not header positions. MISO and the
TP_SDA, TP_SCL, TP_INT, and TP_RST touch pins are unused.
Connect display VCC according to the display module's supply requirements.
These assignments are defined in [`src/main.cpp`](src/main.cpp).

## Buttons

Connect normally open momentary switches:

| Button | Connection |
| --- | --- |
| 1 | GPIO4 to GND |
| 2 | GPIO5 to GND |

Internal pull-ups are enabled; no external resistors are needed. Do not connect
the buttons to 5V. Single press, hold, double click, and combined-button gestures
are configured through [Sidekick button actions](../sidekick/README.md#buttons-and-window-actions).

Board pinout: [Espressif ESP32-S3-DevKitC-1 guide](https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32s3/esp32-s3-devkitc-1/user_guide_v1.1.html).

Firmware 1.10 samples buttons every millisecond independently of video, with
10 ms debounce. Single clicks wait 300 ms to distinguish double clicks.

Run the button gesture regression tests on the host with:

```sh
g++ -std=c++17 -I include test/buttons.test.cpp -o /tmp/sidekick-buttons-test
/tmp/sidekick-buttons-test
```

## Saved playback and overlays

Sidekick 2.0-protocol support is required. The ESP reports the active animation ID
in INFO. Sidekick uploads a replacement only when that ID differs from the desired
video checksum plus conversion version. Two 1.42 MiB payload slots preserve the
active animation during replacement. Chunk acknowledgements, CRCs, frame bounds,
and JPEG headers are checked before the new slot is committed.

Text uses RLE RGBA sprites; timers use uploaded alpha glyphs with colors, position,
value, direction, and an on-device monotonic clock. Up to eight overlays share a
60 KiB packet limit. Overlays remain in RAM across USB disconnects. After a power
cycle/reset, the animation resumes and Sidekick restores the overlays on reconnect.
The idle/saved selection is persisted separately, without erasing the saved slot.

The desktop no longer streams video frames. It polls the API, sends changed
overlays, and keeps a small USB heartbeat for button events. Failed API requests
and interrupted uploads leave the previous animation available. Flash erase and
verification can briefly pause display updates during an upload.
