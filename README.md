# Edrys Serial Plotter Module

Plots serial data from a device at an Edrys station: a line plot of named values, or a radar of angle and
distance (an ultrasonic sensor on a servo). The data comes through the station's terminal
([module-pyxtermjs](https://github.com/edrys-labs/module-pyxtermjs)), where `serial-plotter.py --emit` reads the
serial port. Everyone in the station room sees the same plot. It is plain files without a build step
(`index.html`, `style.css`, `script.js`) and draws on a canvas, with no chart library.

![A radar plot: distances around the sensor from 0° to 132°, the red sweep line at the last angle](screenshot.png)

The module follows the classroom's light or dark theme (the operating system's when opened on its own).

## Usage

Add this URL to your class (Settings → Modules), in the same station room as the terminal:

```
https://edrys-labs.github.io/module-serial-plotter/
```

It can be shown anywhere (`show-in: *`). It only makes sense next to a station's terminal, so set
`showInCustom: station` in the lab.

In the station terminal, run the plotter with `--emit` (the script is in the
`edryslabs/module-pyxtermjs` Docker image):

```bash
serial-plotter.py --emit -t radar -p /dev/ttyACM0 -b 9600
```

Without `--emit` the script draws the plot as text in the terminal instead.

### What the device prints

One sample per line, values separated by commas, tabs or spaces, like the Arduino IDE serial plotter:

- `temp:21.5,hum:40` gives two named series, `12 24` gives `value1` and `value2`; a label may carry a unit
  (`Voltage: 1.23 V`). Text without a number is ignored. The line plot shows up to 6 series.
- `-t radar` reads the first value as the angle (0–180°) and the second as the distance, e.g.
  `position:90,distance:42`. One distance is kept per degree, and a new sweep overwrites the last one.

## Settings

All in `config`; every peer needs the same values.

| Field | Default | Meaning |
|-------|---------|---------|
| `execute` | `execute` | The `execute` setting of the terminal (module-pyxtermjs `stationConfig`) whose output holds the samples. Change it only if you changed it there. |
| `maxPoints` | `250` | Line plot: the last samples shown per series (10–5000). |
| `radarRange` | empty | Radar: the distance of the outer ring. Empty fits the data; points beyond a fixed range are not drawn. |

Example lab entry:

```yaml
- url: https://edrys-labs.github.io/module-serial-plotter/
  config:
    radarRange: 200
  showInCustom: station
  width: half
  height: medium
```

## What it shows

- **Status** (top left): *Waiting for data* until the first samples arrive, *Receiving* while they arrive,
  *No new data* after 3 seconds without any, *Plotter stopped* after the script exits (Ctrl+C).
- **Latest values** (top right): every series with its colour and last value, or the last angle and distance.
- **Clear** (the trash button) empties the plot on your screen only.
- A new run of `serial-plotter.py --emit` starts with an empty plot on every screen.

Someone who joins the room later starts with an empty plot and sees the samples from then on. For the radar,
one sweep fills it again.

## How it works

`serial-plotter.py --emit` draws nothing. About 10 times a second it prints the new samples as an OSC escape
sequence, which terminals have no handler for and so do not show, plus a status line:

```
ESC ] 7770 ; edrys-plot ; {"type":"radar","samples":[[90,42],[91,44]]} BEL
```

The payload is JSON:

| Field | Meaning |
|-------|---------|
| `type` | `line` or `radar` |
| `samples` | line: `{"name": value, …}` per sample; radar: `[angle, distance]` per sample |
| `start` | `true` in the first message of a run: the plot is emptied |
| `stop` | `true` in the last message, when the script exits |

module-pyxtermjs at the station already sends every piece of terminal output to the room, as messages with the
subject `pty-output_<execute>`. This module listens to those messages (`Edrys.onMessage(…, true)`), so the terminal
module needs no change. It accepts them only from the station, and joins a sequence that was split across two
messages. The module sends no messages and keeps no shared state.

## Development

Serve the folder with CORS (e.g. `npx http-server --cors`) and add `http://localhost:8080/` to a class next to
module-pyxtermjs. Without hardware, `docker/arduino/fake-serial.py` in module-pyxtermjs fakes a device:

```bash
fake-serial.py -t radar -l /tmp/ttyFAKE &
serial-plotter.py --emit -t radar -p /tmp/ttyFAKE
```

The end-to-end tests are in
[edrys-module-tests](https://github.com/edrys-labs/edrys-module-tests) (`modules/module-serial-plotter`).
They read the plot through `window.serialPlot.snapshot()`, since the canvas has no text.
