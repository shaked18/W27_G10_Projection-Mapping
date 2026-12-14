// The smart pen on the projector page: where its tip is on the wall, and whether it touches.
//
//   where:   the USB camera sees the ArUco marker on the pen (src/pen/penGeometry.js gives the
//            tip in camera pixels); the startup camera calibration (the projected "barcodes")
//            turns camera pixels into projector pixels.
//   touch:   the ESP32 in the pen sends its touch sensor over UDP to launch.py, which passes
//            it on as "pen" messages (see ESP32/smart_pen/smart_pen.ino).
//
//   Pen.start() / Pen.stop()   use the camera (Draw mode) or let it go
//   Pen.state()                { pos: {x, y} canvas px | null, down, connected, markerSeen, ... }
// The marker search runs in a background thread (src/pen/penWorker.js) so the projection
// keeps drawing smoothly while a camera frame is analysed.
const Pen = (() => {
  const cfg = CONFIG.pen;
  let worker = null;
  let busy = false;               // a frame is being analysed
  let detectMs = 0;
  let active = false;
  let video = null;
  let error = null;
  let lastDetect = 0;
  let measured = null;            // camera intrinsics from pen_tools.py calibrate (launch.py)
  let measuredFrom = null;
  let tipCam = null;              // latest tip, camera pixels
  let markerCorners = null;       // latest pen marker, camera pixels (preview)
  let otherMarkers = [];
  let seenAt = -1e9;
  let pos = null;                 // smoothed tip, canvas pixels
  let button = { down: false, at: -1e9, packets: 0 };
  let tapped = false;             // went down since the last takeTap() (so short taps aren't lost)
  let previewCanvas = null;

  function init() {
    Bus.on("pen", ({ down }) => {
      if (down && !button.down) tapped = true;
      button = { down: !!down, at: performance.now(), packets: button.packets + 1 };
    });
  }

  async function start() {
    if (active) return;
    active = true;
    error = null;
    try {
      video = await UsbCamera.acquire("pen");
      if (!worker) {
        worker = new Worker("src/pen/penWorker.js");
        worker.onmessage = (e) => onResult(e.data);
        worker.onerror = (e) => { error = `pen tracker failed: ${e.message}`; busy = false; };
      }
      if (measured === null) loadIntrinsics();
    } catch (err) {
      error = err.message || String(err);
      active = false;
      video = null;
    }
  }

  function stop() {
    if (!active) return;
    active = false;
    UsbCamera.release("pen");
    video = null;
    tipCam = null;
    pos = null;
  }

  async function loadIntrinsics() {
    measured = false; // only try once
    try {
      const r = await fetch("api/pen-camera", { cache: "no-store" });
      const j = await r.json();
      if (j.camera) {
        measured = j.camera;
        measuredFrom = j.camera.file;
        console.log(`[pen] camera intrinsics from ${measuredFrom}`);
      }
    } catch { /* no launcher: use the rough guess */ }
  }

  /** Called every frame: hands a camera frame to the worker when it is free. */
  function update() {
    if (!active || !video || video.readyState < 2 || !video.videoWidth || busy) return;
    const now = performance.now();
    if (now - lastDetect < cfg.detectEveryMs) return;
    lastDetect = now;
    busy = true;
    createImageBitmap(video)
      .then((frame) => worker.postMessage(
        { frame, offsets: cfg.tipOffsets, size: cfg.markerSize, measured: measured || null, dictionary: cfg.dictionary },
        [frame]))
      .catch(() => (busy = false));
  }

  // How long the marker may be missing before it counts as lost: CONFIG.pen.lostMs, longer
  // when the computer analyses frames slowly (otherwise every gap would break the line).
  const lostLimit = () => Math.max(cfg.lostMs, 2.5 * (detectMs + cfg.detectEveryMs));

  function onResult(r) {
    busy = false;
    detectMs = detectMs ? detectMs * 0.8 + r.ms * 0.2 : r.ms;
    otherMarkers = r.others;
    if (!active || !r.tip) {
      markerCorners = null;
      return;
    }
    const now = performance.now();
    const wasLost = now - seenAt > lostLimit(); // don't smooth from an old position
    tipCam = { x: r.tip.x, y: r.tip.y, w: r.w, h: r.h };
    markerCorners = r.corners;
    seenAt = now;
    const n = Calibration.camToProj(r.tip.x / r.w, r.tip.y / r.h);
    if (!n) { pos = null; return; }
    const p = { x: n.x * width, y: n.y * height };
    pos = !pos || wasLost ? p : { x: pos.x + (p.x - pos.x) * cfg.smoothing, y: pos.y + (p.y - pos.y) * cfg.smoothing };
  }

  /** True once after the pen touched, even if it was lifted again before the next frame. */
  function takeTap() {
    const t = tapped;
    tapped = false;
    return t;
  }

  function state() {
    const now = performance.now();
    const connected = now - button.at < cfg.buttonTimeoutMs;
    const markerSeen = active && now - seenAt < lostLimit();
    const down = connected && button.down;
    return {
      active,
      error,
      calibrated: !!Calibration.result,
      connected,
      down,
      markerSeen,
      pos: markerSeen ? pos : null,
      detectMs: Math.round(detectMs),
      lostMs: Math.round(lostLimit()),
      cameraModel: measuredFrom ? `measured (${measuredFrom})` : "estimated (run pen_tools.py calibrate for accuracy)",
    };
  }

  /** Small JPEG of the camera with the pen marker and tip (for the control window). */
  function snapshot(maxWidth = 360) {
    if (!video || video.readyState < 2 || !video.videoWidth) return null;
    const vw = video.videoWidth, vh = video.videoHeight;
    const w = Math.min(maxWidth, vw), h = Math.round((w * vh) / vw), k = w / vw;
    previewCanvas = previewCanvas || document.createElement("canvas");
    previewCanvas.width = w;
    previewCanvas.height = h;
    const g = previewCanvas.getContext("2d");
    g.drawImage(video, 0, 0, w, h);
    const poly = (pts, colour) => {
      g.strokeStyle = colour;
      g.lineWidth = 2;
      g.beginPath();
      pts.forEach((c, i) => (i ? g.lineTo(c.x * k, c.y * k) : g.moveTo(c.x * k, c.y * k)));
      g.closePath();
      g.stroke();
    };
    // the projection's outline as the camera sees it (from the calibration)
    const sc = Calibration.screenInCamera();
    if (sc) poly(sc.map((p) => ({ x: p.x * vw, y: p.y * vh })), "rgba(79,195,247,0.8)");
    otherMarkers.forEach((c) => poly(c, "#e67e22"));
    const s = state();
    if (markerCorners && s.markerSeen) {
      poly(markerCorners, "#2ecc71");
      const x = tipCam.x * k, y = tipCam.y * k;
      g.strokeStyle = s.down ? "#2ecc71" : "#ff5a5a";
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(x - 10, y); g.lineTo(x + 10, y);
      g.moveTo(x, y - 10); g.lineTo(x, y + 10);
      g.stroke();
    }
    return previewCanvas.toDataURL("image/jpeg", 0.6);
  }

  return { init, start, stop, update, state, takeTap, snapshot, get active() { return active; } };
})();
