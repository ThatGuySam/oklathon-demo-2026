# StarSpace Studio

- `Tease:` See what real projectors would look like on StarSpace46, then run the show.
- `Lede:` Pick one to three projectors and a date and time. The app shows the wall as it would look, and says plainly whether it is bright enough.
- `Why it matters:` The front wall faces south, so start time and street light decide whether the show works.
- `Go deeper:` [What to rent](../research/projectors/memo.md), [light sources](../research/lighting/memo.md), [control it with an agent](agent-control.md), [body tracking tests](tracking-tests.md).

![The building at 8:45 pm with two 20,000 lumen projectors, rated usable](images/studio-evening.jpg)

## Install

Get the file for your computer from [Releases](https://github.com/ThatGuySam/oklathon-demo-2026/releases). Everything is included, and it works with no internet.

| Computer | File | First start |
|---|---|---|
| Windows 10 or 11 | `win-x64-installer.exe`, or `win-x64-portable.exe` to run without installing | Windows warns about an unknown publisher. Choose **More info**, then **Run anyway** |
| Mac, Apple silicon | `mac-arm64.zip` | macOS blocks it. Open **System Settings, Privacy & Security** and choose **Open Anyway** |
| Mac, Intel | `mac-x64.zip` | Same as above |
| Linux | `linux-x64.AppImage`, or `linux-x64.tar.gz` | Make the AppImage executable, then open it |

## Plan the projectors

1. Choose **One**, **Two** or **Three**. One or two cover the front wall. For three, choose **All on the front** for the brightest front wall, or **Two front, one side** to light the east wall too.
2. Pick a model from 20 checked ones, or choose **Custom** and type the lumens, pixels, contrast, zoom range and lens shift. A number outside the allowed range is not used, and the app says what the range is.
3. Set the date and drag the bar along the bottom to change the time. The sun, sky and dusk follow.
4. Read the box at the top right. It gives a rating, the contrast, and the first time that evening the picture looks good.

The rating is for the **faintest part** of the picture, not an average. If part of the wall has no picture, the box says **Partly dark** and names that part. If a projector is on but its numbers cannot be used, the box says which one and why.

![The same show at 2:00, 8:15, 8:45 and 10:00 pm](images/studio-times.jpg)

Street light changes the answer more than anything else after dark, once the canopy lamps are off. The app assumes 10 lux. **Hold a light meter flat against the wall at night and type in what it reads.**

## Send it to projectors

1. Plug in the projectors and set the computer to **extend** its displays, not mirror them.
2. Choose a screen for each projector under **Screens**, then open the outputs.
3. Click an output and press **C** to line it up. Drag the corners, or press **1** to **4** and use the arrow keys. **T** shows a test picture. **Escape** stops sending.

Corners you move by hand stay as they are when you change the model, the layout or anything else. The projector's card then says so, and has a button to go back to the calculated corners.

If the graphics card restarts during a show, the pictures come back by themselves after a few seconds, and the main window says which projector went black. If the main window stops sending for two seconds, the video keeps playing and the players leave the picture until it sends again.

Press **H** to hide every control on the main window. Press **H** or **Escape** to bring them back.

## Let people play

![A diver follows a dancer, with fish, bubbles and rings of light](images/studio-dancer.jpg)

Turn on **Follow a person with a camera** under **People**. The first person to walk in becomes a diver, star, fish or stick figure on the wall. When they leave, the next person gets a turn.

- **The camera sees people somewhere else:** the easiest and most reliable choice. Mark out a lit play area away from the wall.
- **The camera sees the wall:** people stand in front of the picture. Mark the wall's corners, or let the app find them. It turns the wall black, then white, for about two seconds.

If the camera is unplugged or another app is using it, the app says so and tries again every few seconds. You can also choose another camera.

One player at a time works best. When people cross in front of each other, the app can lose track of who was first. Camera pictures stay in the computer's memory. They are never saved or sent, and there is no face recognition. Put up a sign that says so.

To see it without a camera, turn on **Pretend dancer**.

## Not tested yet

- Real projectors, or several real displays plugged in at once
- A real camera at the building, and real children
- An actual light reading at the wall

The building's size comes from one photo and a map. The side wall repeats the front picture as a mirror image.
