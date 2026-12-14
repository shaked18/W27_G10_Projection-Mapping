// Projector page (p5 global mode). The controls are in a separate window, control.html,
// on the laptop screen; they talk to this page through src/remote.js.
// Startup: marker calibration (camera <-> projector) -> setup (choose & place shapes) -> Start game.
//
// Keys on the projector window (optional, everything is also in the control window)
//   marker calibration:  Enter skip · b restart · f fullscreen
//   setup:               Enter start game · c hide/show shape outlines
//                        Delete remove selected shape · b camera calibration · f fullscreen
//                        hold Alt while dragging: no snapping
//   playing:             Esc back to setup · f fullscreen · other keys go to the game

let pMapper;
let font;
let wasDragging = false;

const App = {
  outlines: true, // shape outlines/handles in setup mode
  setOutlines(on) {
    this.outlines = on;
  },
  /** Returns null, or why the game can't start. */
  startGame() {
    const err = GameManager.play();
    if (err) return err;
    Layout.save();
    noCursor();
    return null;
  },
  backToSetup() {
    GameManager.setup();
    cursor();
  },
};

function preload() {
  font = loadFont("assets/fonts/Roboto.ttf"); // WEBGL text needs a loaded font
}

function setup() {
  createCanvas(windowWidth, windowHeight, WEBGL);
  textFont(font);

  pMapper = createProjectionMapper(this);
  GameManager.init(this, pMapper);
  Remote.init();
  Layout.restore().then((from) => console.log(`[layout] restored from ${from}`));

  if (CONFIG.markers.enabled) Calibration.start();
}

let penTriedAt = -1e9;

function draw() {
  background(0);
  const calibrating = Calibration.isActive();

  // Smart pen: the camera follows the pen while Draw is the chosen mode (also in setup, so the
  // control window can show whether the pen is seen). Retries every 5 s if the camera fails.
  const wantPen = GameManager.gameId === "draw";
  if (wantPen && !Pen.active && performance.now() - penTriedAt > 5000) {
    penTriedAt = performance.now();
    Pen.start();
  } else if (!wantPen && Pen.active) {
    Pen.stop();
  }
  Pen.update();

  // Shape handles only in setup (never over the markers or during a game).
  pMapper.calibrate = GameManager.mode === "setup" && App.outlines && !calibrating;
  Remote.update();

  if (calibrating) {
    push();
    translate(-width / 2, -height / 2); // calibration code uses a top-left origin
    Calibration.update(width, height);
    Calibration.draw(this);
    pop();
    return;
  }

  const setupMode = GameManager.mode === "setup";
  if (setupMode) Snapping.update(pMapper, GameManager.shapes); // before drawing, see snapping.js

  GameManager.updateAndDraw(Math.min(deltaTime / 1000, 0.1));

  if (setupMode) {
    Snapping.draw();
    if (!Remote.controlConnected()) drawControlHint();
  }

  // Save once a drag has ended (here, not in mouseReleased: the final snap happens in draw).
  const dragging = !!pMapper.dragged;
  if (wasDragging && !dragging && setupMode) Layout.save();
  wasDragging = dragging;
}

// Shown on the projection when no control window is open.
function drawControlHint() {
  push();
  translate(-width / 2, -height / 2, 5);
  noStroke();
  fill(200);
  textAlign(CENTER, BOTTOM);
  textSize(Math.max(14, Math.min(width, height) * 0.022));
  text(`Controls: open ${location.origin}/control.html on the laptop`, width / 2, height - 24);
  pop();
}

function keyPressed() {
  if (key === "f") {
    toggleFullscreen();
    return false;
  }

  if (Calibration.isActive()) {
    if (keyCode === ENTER) Calibration.stop();
    else if (key === "b") Calibration.start();
    return false;
  }

  if (GameManager.mode === "playing") {
    if (keyCode === ESCAPE) {
      App.backToSetup();
      return false;
    }
    GameManager.onKey(key, true);
    return false;
  }

  // setup mode
  if (document.activeElement && document.activeElement.matches("select, input")) return;
  if (keyCode === ENTER) App.startGame();
  else if (key === "c") App.setOutlines(!App.outlines);
  else if (key === "b") Calibration.start();
  else if (keyCode === DELETE || keyCode === BACKSPACE) {
    const sel = GameManager.selected();
    if (sel) {
      GameManager.removeShape(sel.uid);
      Layout.save();
    }
  } else return;
  return false;
}

function keyReleased() {
  if (GameManager.mode === "playing") GameManager.onKey(key, false);
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  Calibration.resized();
}

// Fullscreen on the projector: the first non-primary screen when the browser supports the
// Window Management API (Chrome/Edge; asks for "window management" permission once),
// otherwise the screen the window is on. Must run from a key press (user gesture).
async function toggleFullscreen() {
  if (document.fullscreenElement) return document.exitFullscreen();
  const el = document.documentElement;
  try {
    if ("getScreenDetails" in window) {
      const details = await window.getScreenDetails();
      const projector = details.screens.find((s) => !s.isPrimary);
      if (projector) return await el.requestFullscreen({ screen: projector });
    }
  } catch (err) {
    console.warn("[fullscreen] second screen not available, using current screen:", err);
  }
  return el.requestFullscreen();
}
