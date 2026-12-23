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
| `validate` | Checks the settings file |
| `validate FILE` | Checks another file |
| `projectors` | Lists the projectors in the settings |
| `displays` | Lists the displays the app last saw |
| `status` | Prints what the running app reports |

Add `--settings FILE` to use another file. Start the app with the same option, so both use it.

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

## Edit the file yourself

You can also write the JSON file directly. Write the new version to a second file in the same folder, then rename it over the first. The app also copes with a file that is saved in place.

After an edit, run `status` and read `problem`. It is `null` when the edit was accepted. Allow a second first.

- **A mistake in the file:** the app keeps running with the last good settings. The control window shows the reason, unless its controls are hidden.
- **The file is removed:** the app keeps running and writes the file again at the next change.
- **You and the app save at the same moment:** your edit wins if the app has not read it yet.

## Files beside the settings file

| File | What it holds |
|---|---|
| `settings.json.last-good` | The last settings that worked |
| `settings.json.rejected` | A broken edit that the app had to replace |
| `settings.json.status` | Displays, open outputs and any problem |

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

This opens the control window and the outputs, saves a picture of each and writes `result.json`. It edits, breaks and deletes its own settings file, plays the show video, and runs the body tracker on a made-up camera picture. It uses its own settings, so it does not change yours. The exit code is 0 when everything passed and 1 when something failed.

On a Linux machine with no display, add `--ozone-platform=headless "--screen-info={1920x1080}{1920,0 1920x1080}"`. That makes up two displays. Without the second option the made-up display has a single pixel.
