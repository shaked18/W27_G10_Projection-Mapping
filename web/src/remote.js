// Projector side of the control window (control.html): carries out its commands and keeps
// it up to date with the projector's state. See src/bus.js for how messages travel.
const Remote = (() => {
  let lastState = "";
  let lastSent = 0;
  let lastPreview = 0;
  let lastControlSeen = 0;
  let lastCameraScan = -1e9;
  let penPreview = false;
  let lastPenPreview = 0;

  function init() {
    Bus.connect("projector");
    Pen.init();

    Bus.on("hello", () => {
      lastControlSeen = performance.now();
      sendState(true);
    });
    Bus.on("ping", () => (lastControlSeen = performance.now()));

    // shapes
    Bus.on("addShape", ({ kind }) => {
      const shape = GameManager.addShape({ kind });
      GameManager.select(shape.uid);
      Layout.save();
    });
    Bus.on("removeShape", ({ uid }) => {
      GameManager.removeShape(uid);
      Layout.save();
    });
    Bus.on("select", ({ uid }) => GameManager.select(uid));
    Bus.on("outlines", ({ on }) => App.setOutlines(on));
    Bus.on("snap", ({ on }) => (Snapping.enabled = on));

    // game
    Bus.on("setGame", ({ game }) => {
      GameManager.setGame(game);
      Layout.save();
    });
    Bus.on("setRole", ({ uid, role }) => {
      GameManager.setRole(uid, role);
      Layout.save();
    });
    Bus.on("start", () => {
      const err = App.startGame();
      if (err) Bus.send("error", { message: err });
    });
    Bus.on("stop", () => App.backToSetup());
    Bus.on("key", ({ key, down }) => GameManager.onKey(key, down));

    // media sources (Media mode); the files are already in web/media/ (launch.py)
    Bus.on("addMedia", (spec) => {
      const source = MediaLibrary.add(spec);
      // new source: shapes that show nothing yet get it
      for (const s of GameManager.shapes) if (!MediaLibrary.get(s.roles.media)) s.roles.media = source.id;
      Layout.save();
    });
    Bus.on("updateMedia", ({ id, patch }) => {
      MediaLibrary.update(id, patch || {});
      Layout.save();
    });
    Bus.on("restartMedia", ({ id }) => MediaLibrary.restart(id));
    Bus.on("removeMedia", ({ id }) => {
      MediaLibrary.remove(id);
      Layout.save();
    });
    Bus.on("refreshCameras", () => MediaLibrary.refreshCameras());

    // Draw mode (tools are also on the projected tool bar)
    Bus.on("drawTool", (patch) => DrawBoard.setTool(patch || {}));
    Bus.on("drawUndo", () => DrawBoard.undo());
    Bus.on("drawClear", () => DrawBoard.clear());
    Bus.on("saveDrawing", () => {
      const roles = GameManager.roles();
      const shapes = GameManager.shapes.map((s) => ({ uid: s.uid, role: roles[s.uid], outline: () => Wall.outline(s) }));
      Bus.send("drawing", { img: DrawBoard.snapshot(shapes) });
    });
    Bus.on("penPreview", ({ on }) => (penPreview = !!on));

    // camera + layout
    Bus.on("cameraCalibration", () => Calibration.start());
    Bus.on("skipCalibration", () => Calibration.stop());
    Bus.on("exportLayout", () => Bus.send("layout", Layout.toJson()));
    Bus.on("importLayout", (json) => {
      try {
        Layout.replace(json);
      } catch (err) {
        Bus.send("error", { message: `Could not import layout: ${err.message}` });
      }
    });
  }

  function state() {
    const sel = GameManager.selected();
    const roles = GameManager.roles();
    const colors = GameManager.colors();
    return {
      mode: GameManager.mode,
      game: GameManager.gameId,
      problem: GameManager.problem(),
      outlines: App.outlines,
      snap: Snapping.enabled,
      shapes: GameManager.shapes.map((s) => ({
        uid: s.uid, name: s.name, kind: s.kind, role: roles[s.uid], color: colors[s.uid], selected: s === sel,
      })),
      games: GameRegistry.list().map((g) => ({
        id: g.id, name: g.name, description: g.description || "", help: g.help || "", liveRoles: !!g.liveRoles,
        roles: g.roles.map((r) => ({ id: r.id, label: r.label, color: r.color })),
      })),
      kinds: Object.fromEntries(Object.entries(SHAPE_KINDS).map(([k, v]) => [k, v.label])),
      calibration: Calibration.status(),
      media: MediaLibrary.state(),
      draw: DrawBoard.state(),
      pen: (({ pos, ...rest }) => rest)(Pen.state()), // without the position (changes every frame)
    };
  }

  function sendState(force = false) {
    const s = JSON.stringify(state());
    const now = performance.now();
    // Send when something changed, and at least every second (so the control window
    // knows the projector is alive).
    if (force || s !== lastState || now - lastSent > 1000) {
      Bus.send("state", JSON.parse(s));
      lastState = s;
      lastSent = now;
    }
  }

  /** Called every frame from draw(). */
  function update() {
    if (performance.now() - lastCameraScan > 5000) {
      MediaLibrary.refreshCameras(); // camera names for the Media card
      lastCameraScan = performance.now();
    }
    if (performance.now() - lastSent > 100) sendState();
    // Pen camera view for the Draw card (~4 fps) while it is open there.
    if (penPreview && Pen.active && performance.now() - lastPenPreview > 250) {
      const img = Pen.snapshot();
      if (img) Bus.send("penPreview", { img });
      lastPenPreview = performance.now();
    }
    // Camera preview while the marker calibration is looking for markers (~4 fps).
    if (Calibration.state === "searching" && performance.now() - lastPreview > 250) {
      const img = Calibration.snapshot();
      if (img) Bus.send("preview", { img });
      lastPreview = performance.now();
    }
  }

  /** True if a control window was heard from in the last few seconds. */
  const controlConnected = () => performance.now() - lastControlSeen < 4000;

  return { init, update, controlConnected };
})();
