# Projection-mapping web app

Interactive games projected onto real objects and walls. Built on
[p5.js](https://p5js.org/) (WEBGL) and [p5.mapper](https://github.com/jdeboi/p5.mapper) for
shape calibration, with [js-aruco2](https://github.com/damianofalcioni/js-aruco2) for the
startup camera calibration. Plain HTML/JS, no build step, no npm install.

## Run

1. Connect the projector and set Windows to **Extend** (Win+P → Extend), not Duplicate.
2. Plug in the USB camera (Arducam).
3. From the repo root:

   ```bash
   python web/launch.py          # --list shows the screens, --screen N picks one
   ```

   It serves `web/` on http://localhost:8000 and opens **two windows**, as the legacy app did:
   - **Projector** (`index.html`): fullscreen on the projector (the first non-primary screen).
     It shows only the projection. It uses its own browser profile that allows the camera
     automatically, so nobody has to click "Allow" on the projector.
   - **Control** (`control.html`): a normal window on the laptop screen with all the controls
     (see below).

   If no second screen is found, it warns and opens the projector page as a normal window.
4. In the control window, watch the camera preview and aim the camera until all 4 markers are
   outlined in green.
5. Pick a game, add shapes, drag them onto your objects on the projector screen, check each
   shape's role and press **▶ Start game**.

Stop with Ctrl+C in the terminal; this also closes both windows.

Without the launcher: run `python -m http.server 8000` inside `web/` and open both
http://localhost:8000/index.html and http://localhost:8000/control.html **in the same browser**
(they then talk through BroadcastChannel). In the projector page press `f`: in Chrome/Edge it goes
fullscreen on the second screen after asking for "window management" permission once. The pages
must be served from `http://localhost`, because browsers block the camera on `file://`.

**Camera:** only the camera whose name contains `CONFIG.camera.labelContains` (`"Arducam"`) is
used. If it is missing, calibration shows an error naming the connected cameras. It never falls
back to the laptop camera.

## Startup: marker ("barcode") calibration

At startup the projector shows 4 ArUco markers (ids 0–3, dictionary `ARUCO_MIP_36h12`) near its
corners. The browser camera finds them, and once all 4 are seen steadily the app computes a
**homography between the camera image and the projector canvas**. It is saved in `localStorage`,
so it survives a reload, and is available everywhere as `Calibration`:

```js
Calibration.camToProj(u, v)   // camera point (0..1) -> projector point (0..1)
Calibration.projToCam(x, y)   // projector point (0..1) -> camera point (0..1)
Calibration.screenInCamera()  // the projection's 4 corners in the camera image (0..1)
```

This lets a game turn something the camera sees (a hand, a ball, the smart pen) into projector
coordinates. Use **Skip** / **Run camera calibration** in the control window to skip it or run it again. Settings (marker size, camera choice,
stability) are in `src/config.js`.

> Tested in headless Chrome with a simulated camera (the marker screen warped in perspective):
> the projection corners it recovered were within about 1 px of the true ones. On real hardware,
> poor focus, glare, or markers that are too small in the camera image make detection
> harder. If that happens, increase `markers.sizeFrac`.

## Control window and Start game

The projector page owns the shapes, games and calibration. The control window on the laptop
shows its state and sends commands to it:

- **Camera calibration**: status, a live camera preview with the detected markers outlined
  (green = found), **Run camera calibration** and **Skip**.
- **Game**: the game for the whole wall, with a short description. If the shapes' roles don't
  fit the game, a red message explains why and Start stays disabled.
- **Add a shape**: Rectangle, Triangle, Polygon or Curve. The new shape appears in the middle
  of the projection; move the mouse onto the projector screen and drag its corners or points
  onto the real object, or drag inside it to move it.
- **On the wall**: the shapes. Click one to select it, pick its **role** in the current game in
  the dropdown (the dot shows the role colour), use ✕ to remove it. **Snap points** turns
  snapping on or off; **Show outlines** hides or shows the drag handles.
- **Export / Import layout**: download or load `layout.json`.
- **▶ Start game / ■ Stop game**: Start hides the outlines and starts the game from the
  beginning; Stop returns to setup. While a game runs, the arrow keys and Space pressed in the
  control window are passed to the game, so you can play from the laptop.

The badge at the top shows whether the projector page is connected. If the projector page has no
control window, it projects the control window's address at the bottom of the wall.

The layout (shapes, positions, roles, chosen game, media sources) is saved on the projector side automatically
and restored on the next start. A fresh browser loads `maps/layout.json` if it exists, otherwise
one rectangle.

## Snapping (aligning points)

While you drag a point on the projector screen:

- If it comes within `CONFIG.snap.distance` (15 px) of a point of **another** shape, it jumps
  exactly onto it. A ring shows the target. This makes shapes that touch share corners exactly.
- Otherwise, if its x or y is within `CONFIG.snap.alignDistance` (8 px) of another point (of any
  shape), it lines up with it. A cyan guide line shows the alignment, so edges come out
  straight and level.
- Dragging a whole shape snaps its nearest corner onto another shape's corner.
- Hold **Alt** while dragging to place freely, or untick **Snap points** in the control window.

For curves only the anchor points snap (the handles in between follow their anchor).

## Games and roles

One game runs across the whole wall at a time. Each shape has a **role** in that game, set in
the control window. Roles are filled in automatically when you add shapes or switch game, and
you can change them. Each shape remembers its role per game.

| Game | Roles | Play |
|---|---|---|
| **Snake** | Floor / Off | The snake moves on a grid over all Floor shapes together. When it leaves a shape it glides across the gap to the next floor in the same direction, and wraps from one edge of the wall to the other. It speeds up as it grows and only dies by biting itself. Arrows steer; Space starts, pauses, restarts. |
| **Breakout** | Main screen / Obstacle / Off | The Main screen (must be a Rectangle) is the playfield with paddle, ball and bricks. Obstacle shapes are real objects on the wall, each lit in its own colour: the ball bounces off them, they can't be destroyed, and bricks behind them are left out. Left/Right arrows (or the mouse over the playfield) move the paddle; Space launches. |
| **Draw (smart pen)** | Canvas / Tool bar / Off | Draw on the Canvas shapes with the smart pen (or the mouse on the projector screen). The Tool bar is always projected (added automatically on the canvas) with colours, sizes, eraser, undo and clear; touch a button with the pen. See below. |
| **Media (image / video)** | one per media source (A, B, …) / Off | Pictures, videos or a live camera on the shapes; see below. Space pauses / plays all videos. |
| **Pulse (test)** | On / Off | Test pattern on each On shape, for checking the alignment. Space changes the colour. |

Settings (grid size, speeds, lives, playfield size) are in `CONFIG.snake` and `CONFIG.breakout`.

## Draw mode and the smart pen

The smart pen (Shaked's design, `ESP32/smart_pen/smart_pen.ino`) has a touch sensor at the tip
and an ArUco marker (id 5, OpenCV dictionary `DICT_4X4_50`) on its back end.

- **Where the tip is:** the USB camera sees the marker. From the marker's corners the app
  computes the pen's position and angle, then the tip 17 cm in front of it (`CONFIG.pen`, the
  same numbers as `legacy/python-opencv/src/pen_config.py`). The startup camera calibration
  (the projected barcodes) turns that camera point into a point on the projection, so the app
  knows which shape the pen touches and where.
- **Whether it touches:** the ESP32 sends `PEN,<seq>,<1|0>` over UDP to port 5005 every 20 ms.
  `launch.py` receives it and passes it to the projector page. In `smart_pen.ino`, set the Wi-Fi
  name and password, and `pc_ip` to this laptop's IP address. The first time, Windows may ask
  whether Python may use the network: allow it on private networks.

Setup:

1. Print the marker: `python legacy/python-opencv/src/pen_tools.py print` (A4, 100% scale),
   glue it to the back of the pen, and measure the black square. If it isn't 5 cm, or the pen
   isn't 17 cm long, change `CONFIG.pen` (and `pen_config.py`).
2. Optional, for better accuracy: calibrate the camera lens once with the checkerboard,
   `python legacy/python-opencv/src/pen_tools.py calibrate --camera <index>`. `launch.py` reads the
   result (`camera_calibration.npz`) automatically; without it a rough estimate is used.
3. Run the camera calibration (projected barcodes) with the camera where it will stay.
4. Choose **Draw (smart pen)**. Your shapes become Canvases. A **Tool bar** rectangle is added
   automatically along the bottom of the biggest canvas. It is always projected and can't be
   removed: if it is deleted, a new one appears. On the projector screen, drag its corners to
   place and size it; in setup it already shows its real buttons. It may sit on top of a canvas:
   lines never cover it, and touching it picks a tool instead of drawing.
5. The **Draw** card in the control window shows whether the camera is on and calibrated,
   whether the pen's marker is seen, and whether the pen is connected and touching.
   **Pen camera** shows what the camera sees: the pen marker in green, with a cross at the
   computed tip (green while touching).

While drawing, a ring on the wall follows the pen tip. A line stays inside the shape it started
on. If the marker is hidden for less than 0.25 s while you draw, the line continues. The Draw card
has the same tools as the projected bar, plus **Board** (black, dark grey or white) and
**Save picture** (PNG). The drawing is kept when you stop and start again.

> Tested without the real pen: a video of the marker moving was used as the camera. The tip
> computed from it was compared with the true tip, and ESP32-style UDP packets were sent to
> port 5005. Against Shaked's OpenCV version on the same images, the tip was within a few camera
> pixels. Not yet tried with the real pen and camera.

## Media mode (images, videos, cameras)

Choose **Media (image / video)** as the game. The **Media** card in the control window adds
*sources*, each with a letter and colour:

- **📁 File**: images or videos from the laptop (jpg, png, gif, webp, mp4, webm, mov, ...).
- **🔍 Search**: free images and videos, no account or key needed: **Wikimedia Commons** (images
  and videos) and **Openverse** (images). Hover a result to see its licence; click it to add it.
  **Search Google Images ↗** opens Google in a new window. There, right-click a picture,
  choose "Copy image address", and paste it under Link.
- **🔗 Link**: the address of an image or video file. Pages (like a YouTube page) are not files
  and are refused with an explanation.
- **📷 Camera**: a live camera connected to the laptop.

`launch.py` stores uploaded and downloaded files in `web/media/`. That folder is ignored by git,
so the layout refers to files that stay on this computer.

Every shape picks a source in **On the wall**. You can change it while the media is playing.

- Shapes with the **same source** show the same media; a video is one player, so it stays in sync.
  **Span over shapes** spreads one picture over the whole group, as if one big picture were
  projected and each shape shows the part that falls on it. **Copy on each** shows the whole
  picture on every shape, warped to fit it.
- Shapes with **different sources** show different media; several videos can play at once.
- **Fill** crops to fill the shape, **Fit inside** shows all of it with black bars, **Stretch**
  distorts it to fit.
- Videos: play/pause, back to the start, loop, mute, and a volume bar, separately per video.
  The sound comes out of the laptop. Videos only play while the mode is running (Start).

Searching and downloading need the launcher (`python web/launch.py`) and an internet connection.

> Tested in headless Chrome through the real control window: file upload, link download, search
> (24 video results), and a simulated camera. Span and copy were checked on screenshots. The
> volume bar, mute and pause each changed the video on the projector. The sources came back
> after a reload.

> Tested in headless Chrome by running the game logic directly: the snake crossed a gap between
> a rectangle and a hexagon and wrapped at the edge, always staying on the floor; the Breakout ball
> bounced off a triangle obstacle, bricks behind it were left out, and a triangle set as Main screen
> was refused. Not yet tried with the real projector.

## Keys

Control window: `Enter` start game, `Esc` stop game.

Projector window (optional; everything is also in the control window):

| Mode | Key | Action |
|---|---|---|
| any | `f` | fullscreen (on the second screen if there is one) |
| marker calibration | `Enter` / `b` | skip / restart |
| setup | `Enter` | start game |
| setup | `c` | hide / show shape outlines |
| setup | `Delete` | remove the selected shape |
| setup | `b` | camera (marker) calibration |
| playing | `Esc` | back to setup |
| playing | others | passed to the game (arrows, `Space`) |

Curves: hold `Shift` and click to add a segment (p5.mapper behaviour).

## Structure

```
web/
  launch.py                  server + message relay; opens projector + control windows;
                             smart pen UDP (port 5005); media upload/search
  index.html                 projector page: loads vendor libs + src/ in order
  control.html               control window (laptop)
  vendor/                    pinned p5 1.11, p5.mapper 1.1.0, js-aruco2 (see vendor/LICENSES.md)
  assets/fonts/              font for WEBGL text
  maps/layout.json           optional default layout (from "Export layout")
  media/                     images/videos added in the Media mode (not in git)
  src/
    config.js                all settings
    camera.js                the USB camera, shared by calibration and the smart pen
    pen/
      penGeometry.js         pen marker dictionary, sub-pixel corners, marker pose -> tip
      penWorker.js           finds the pen marker in camera frames (background thread)
      pen.js                 pen tip on the wall + touch state from the ESP32
    calibration/
      homography.js          homography solve/apply/invert
      markerCalibration.js   projects markers, reads the USB camera, computes Calibration
    gameRegistry.js          GameRegistry.register({ id, name, roles, create, ... }); interface docs
    wall.js                  shape outlines in canvas pixels, point-in-shape, masks, rectangle frame
    snapping.js              point snapping and alignment guides while dragging
    surfaces.js              shape kinds (SHAPE_KINDS) and creating/removing mapper shapes
    media.js                 media sources for the Media mode (images, videos, cameras)
    games/
      snake.js               Snake across the Floor shapes
      breakout.js            Breakout on a Main screen with Obstacle shapes
      media.js               Media mode: sources on shapes, span / copy
      draw.js                Draw mode: canvases, projected tool bar, strokes
      pulse.js               alignment test pattern
      GAME_TEMPLATE.js       copy this to start a game (not loaded)
    gameManager.js           shapes, roles, the running game, setup/playing mode
    layout.js                save/restore/export/import of the layout
    bus.js                   messages between the two windows (relay or BroadcastChannel)
    remote.js                projector side: runs commands, sends state + camera preview
    control/control.js, .css control window UI
    main.js                  projector page: p5 setup/draw, keys
```

## Adding a game

1. Copy `src/games/GAME_TEMPLATE.js` to `src/games/<name>.js`; set `id`, `name` and `roles`.
2. Add a `<script>` tag for it in `index.html`, before `gameManager.js`.
3. It now appears in the control window's Game list.

`create(ctx)` gets the shapes as `{ uid, name, kind, role, outline() }` (outline in projector
canvas pixels) plus `ctx.isDown(key)` and `ctx.mouse()`. Each frame `draw(out)` can draw:

- `out.surface(shape, w, h)`: a normal 2D `p5.Graphics` of size w×h that the mapper warps
  onto that shape, so the game never deals with perspective (Breakout's obstacles, Pulse).
- `out.wall(shapes)`: a 2D layer the size of the projector canvas, shown only inside the given
  shapes. Use it for things that move between shapes (Snake).

`Wall.quadFrame(shape)` turns canvas pixels into a rectangle shape's own 0..1 coordinates and
back (Breakout uses it to place obstacles in its playfield). Optional `validate(shapes)` returns a
message when the roles don't fit; `autoRoles` picks roles for new shapes; `shapeColors` gives
shapes their own colour (Breakout's obstacles); `liveRoles: true` lets roles change while it runs. See
`src/gameRegistry.js` for the full interface.
