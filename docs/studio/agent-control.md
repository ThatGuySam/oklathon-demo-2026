# Control StarSpace Studio from the command line

- `Tease:` Change the show while it runs, from a terminal or an agent.
- `Lede:` One JSON file holds the whole setup. The app reads it four times a second, so an edit should show up within a second.
- `Why it matters:` A bad edit does not stop the show. The app keeps the last good settings and says what is wrong.
- `Go deeper:` [Settings and their meaning](../../studio/src/shared/types.ts).

## Start

Open the app once. It makes the settings file when it first saves. Then run commands from the repository root:

```sh
bun scripts/studio/studio.ts path
bun scripts/studio/studio.ts projectors
bun scripts/studio/studio.ts print conditions
```

## Commands

| Command | What it does |
|---|---|
| `path` | Prints where the settings file is |
| `print` | Prints all settings |
| `print PATH` | Prints one value |
| `set PATH VALUE` | Checks and saves one value |
| `validate` | Checks the settings file, with the same code that runs the simulation |
| `validate FILE` | Checks another file |
| `projectors` | Lists the projectors in the settings |
| `displays` | Lists the displays the app last saw |
| `status` | Prints what the running app reports |

Add `--settings FILE` to use another file. Start the app with the same option, so both use it.

`set` refuses a value that the simulator cannot use, such as a model that does not exist, a shortest throw above the longest, or 2:30 am on the night the clocks go forward. If the file already has such a mistake, `set` saves the value so you can fix one at a time. It then ends with 1 and lists what is still wrong.

The exit code is 0 when it worked, 1 when it failed and 2 when the command was not understood.

## Examples

```sh
# A custom projector with 12,000 lumens
bun scripts/studio/studio.ts set projectors.0.spec custom
bun scripts/studio/studio.ts set projectors.0.custom.lumens 12000

# Later in the evening
bun scripts/studio/studio.ts set conditions.time 21:45

# Send the second projector to the display with id 3
bun scripts/studio/studio.ts displays
bun scripts/studio/studio.ts set projectors.1.displayId 3

# Your own video
bun scripts/studio/studio.ts set show.source /full/path/to/show.mp4
```

A path is made of names and numbers with dots between them. Lists start at 0, so the first projector is `projectors.0`. Projector model ids are in `studio/data/projectors.json`.

Changing `spec` does not move the projector. Its `position`, `throwRatio` and `corners` stay as they were, so the new lens may not fit. Set those too, or choose the model in the app, which places the projector again.

To raise both ends of a zoom range, set `throwMax` first. To lower both, set `throwMin` first.

## Edit the file yourself

You can also write the JSON file directly. Write the new version to a second file in the same folder, then rename it over the first. The app also copes with a file that is saved in place.

After an edit, wait a second, run `status` and read `problem`. It is `null` when the settings are in use and every open output has a picture on its own display. Otherwise it says what is wrong in plain words.

- **A mistake in the file:** the app keeps running with the last good settings. The control window shows the reason, unless its controls are hidden.
- **A value the simulator cannot use:** the same as a mistake when it comes from outside. A number that someone is still typing in the panel is saved, so the outputs keep following other changes, and `problem` names it.
- **The file is removed:** the app keeps running and writes the file again at the next change.
- **You and the app save at the same moment:** your edit wins if the app has not read it yet.

## Watch the outputs

`status` lists each open output:

| Value | What it means |
|---|---|
| `connected` | `false` while its display is unplugged. The output opens again when the display is back |
| `picture` | `starting`, `ok` or `lost`. It is `null` while the display is unplugged |
| `misplaced` | `true` when the desktop put the output on another display than the one it was given |

The app looks at every output every 2 seconds. When the graphics driver resets, `picture` turns to `lost` and `problem` names the projector. The page tries to recover by itself. If that takes more than 10 seconds, the app loads the page again, and keeps trying. A short reset can be over before the app looks.

`displays` gives `x` and `y`, the place of each display on the desktop. When two identical projectors drop out and come back, the app uses their place to keep left and right.

If the control window crashes, the outputs stay open and the app loads the controls again.

When an output covers the controls, press **Escape** to close the outputs. It works whichever window has the keyboard.

## Files beside the settings file

| File | What it holds |
|---|---|
| `settings.json.last-good` | The last settings that worked |
| `settings.json.rejected` | A broken edit that the app had to replace |
| `settings.json.status` | Displays, open outputs and any problem |

## Linux and Wayland

Wayland does not let an app choose a display for its window, so the app uses X11 through XWayland. It does this however you start it, and XWayland has to be installed. If you pass `--ozone-platform` yourself, the app keeps your choice, and outputs may open on the wrong display.

Sway puts every new window on the display in use, even with X11. The app cannot change that. It sets `misplaced` and says so in `problem`. Move the output with the keys Sway uses for that, or use another desktop for the show.

## Without Bun

The app has the same commands after `--cli`:

```sh
starspace-studio --cli displays
```

This starts Electron, so on Linux it needs a desktop session, or `--ozone-platform=headless` before `--cli`. On Windows the terminal may not wait for it to finish. Use the Bun script there when you can.

## Test the app

```sh
starspace-studio --self-test OUTPUT_FOLDER
```

This opens the control window and the outputs, saves a picture of each and writes `result.json`. It edits, breaks and deletes its own settings file. It kills the graphics process and crashes the control page, and checks that every picture comes back. Then it plays the show video and runs the body tracker on a made-up camera picture. It uses its own settings, so it does not change yours.

| Exit code | `outcome` | What it means |
|---|---|---|
| 0 | `passed` | Everything worked |
| 1 | `failed` | `problems` says what went wrong |
| 3 | `not tested` | Nothing went wrong, but this computer has no graphics, so nobody knows whether the app can draw |

On a Linux machine with no display, add `--ozone-platform=headless "--screen-info={1920x1080}{1920,0 1920x1080}"`. That makes up two displays. Without the second option the made-up display has a single pixel.
