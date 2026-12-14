// Startup camera calibration with projected ArUco markers ("barcodes").
//
// 1. Projects 4 markers (ids 0-3) near the corners of the projection.
// 2. The camera (browser getUserMedia) looks at the wall; js-aruco2 finds the markers.
// 3. Once all 4 are seen for a few frames in a row, a homography between camera
//    image and projector canvas is computed and saved in localStorage.
//
// Result (all coordinates normalised 0..1, so it survives camera resolution changes):
//   Calibration.camToProj(u, v)    camera point  -> projector point
//   Calibration.projToCam(x, y)    projector point -> camera point
//   Calibration.screenInCamera()   where the 4 corners of the projection are in the camera image
// Use toCanvas()/fromCanvas() to convert to pixel coordinates of the current canvas.
const Calibration = (() => {
  const cfg = CONFIG.markers;
  const dictionary = new AR.Dictionary(cfg.dictionary);
  const detector = new AR.Detector({ dictionaryName: cfg.dictionary });

  let state = "idle"; // idle | starting | searching | done | error
  let message = "";
  let result = load();
  let video = null;
  let canvas = null;
  let ctx = null;
  let lastDetect = 0;
  let history = [];  // consecutive detections where every marker was found
  let seen = {};     // id -> true, latest detection (for on-screen feedback)
  let lastMarkers = []; // latest detected markers, corners normalised 0..1 (for the preview)
  let previewCanvas = null;
  let doneAt = 0;

  // ---------- marker layout on the projector canvas ----------
  function layout(w, h) {
    const s = Math.min(w, h);
    const size = Math.round(s * cfg.sizeFrac);
    const m = Math.round(s * cfg.marginFrac);
    const tl = [
      { x: m, y: m },
      { x: w - m - size, y: m },
      { x: w - m - size, y: h - m - size },
      { x: m, y: h - m - size },
    ];
    return cfg.ids.map((id, i) => ({
      id,
      x: tl[i].x,
      y: tl[i].y,
      size,
      center: { x: (tl[i].x + size / 2) / w, y: (tl[i].y + size / 2) / h },
    }));
  }

  // Bits of a marker as a size x size grid (1 = white), same codes the detector uses.
  function bits(id) {
    const code = dictionary.codeList[id];
    const n = dictionary.markSize - 2;
    const grid = [];
    for (let y = 0; y < n; y++) grid.push([...code.slice(y * n, y * n + n)].map(Number));
    return grid;
  }
  const bitCache = {};

  // ---------- camera (shared with the smart pen, see src/camera.js) ----------
  async function openCamera() {
    video = await UsbCamera.acquire("calibration");
    canvas = canvas || document.createElement("canvas");
    ctx = ctx || canvas.getContext("2d", { willReadFrequently: true });
  }

  function closeCamera() {
    UsbCamera.release("calibration");
    video = null;
  }

  // ---------- detection ----------
  function detectOnce(w, h) {
    if (!video || video.readyState < 2 || !video.videoWidth) return;
    const dw = cfg.detectWidth;
    const dh = Math.round((dw * video.videoHeight) / video.videoWidth);
    if (canvas.width !== dw || canvas.height !== dh) {
      canvas.width = dw;
      canvas.height = dh;
    }
    ctx.drawImage(video, 0, 0, dw, dh);
    const found = detector.detect(ctx.getImageData(0, 0, dw, dh));
    lastMarkers = found.map((mk) => ({
      id: mk.id,
      wanted: cfg.ids.includes(mk.id),
      corners: mk.corners.map((c) => ({ x: c.x / dw, y: c.y / dh })),
    }));

    // Keep the largest instance of each wanted id; centre in normalised camera coords.
    const best = {};
    for (const mk of found) {
      if (!cfg.ids.includes(mk.id)) continue;
      const c = mk.corners;
      const area = Math.abs(
        (c[0].x - c[2].x) * (c[1].y - c[3].y) - (c[1].x - c[3].x) * (c[0].y - c[2].y)
      ) / 2;
      if (!best[mk.id] || area > best[mk.id].area) {
        const ctr = Homography.quadCenter(c);
        best[mk.id] = { area, center: { x: ctr.x / dw, y: ctr.y / dh } };
      }
    }
    seen = {};
    for (const id in best) seen[id] = true;

    if (Object.keys(best).length < cfg.ids.length) {
      history = [];
      return;
    }
    history.push(best);
    if (history.length >= cfg.stableFrames) solve(w, h, video.videoWidth, video.videoHeight);
  }

  function solve(w, h, camW, camH) {
    const proj = layout(w, h);
    const camPts = [];
    const projPts = [];
    for (const mk of proj) {
      const avg = { x: 0, y: 0 };
      for (const frame of history) {
        avg.x += frame[mk.id].center.x / history.length;
        avg.y += frame[mk.id].center.y / history.length;
      }
      camPts.push(avg);
      projPts.push(mk.center);
    }
    const H = Homography.fromPoints(camPts, projPts);
    const Hinv = H && Homography.invert(H);
    if (!H || !Hinv) {
      history = [];
      message = "Markers found but geometry is degenerate – move the camera and retry";
      return;
    }
    result = {
      camToProj: H,
      projToCam: Hinv,
      camPoints: camPts,
      projPoints: projPts,
      camera: { width: camW, height: camH },
      canvas: { width: w, height: h },
      createdAt: new Date().toISOString(),
    };
    localStorage.setItem(cfg.storageKey, JSON.stringify(result));
    console.log("[calibration] done", result, "projection corners in camera:", screenInCamera());
    state = "done";
    doneAt = performance.now();
    closeCamera();
  }

  function load() {
    try {
      return JSON.parse(localStorage.getItem(cfg.storageKey)) || null;
    } catch {
      return null;
    }
  }

  // ---------- public ----------
  async function start() {
    history = [];
    seen = {};
    message = "";
    state = "starting";
    try {
      if (!video) await openCamera();
      if (state !== "starting") {
        // Skip was pressed while the camera was opening: stay stopped.
        closeCamera();
        return;
      }
      state = "searching";
    } catch (err) {
      console.error("[calibration]", err);
      state = "error";
      message = `Camera error: ${err.message || err}`;
    }
  }

  function stop() {
    closeCamera();
    state = "idle";
    seen = {};
    lastMarkers = [];
  }

  /** True while the calibration screen should be shown (includes a short "done" message). */
  function isActive() {
    if (state === "done") return performance.now() - doneAt < 1500;
    return state === "starting" || state === "searching" || state === "error";
  }

  function update(w, h) {
    if (state !== "searching") return;
    const now = performance.now();
    if (now - lastDetect < cfg.detectEveryMs) return;
    lastDetect = now;
    detectOnce(w, h);
  }

  /** Called when the canvas size changes: marker positions moved, so start counting again. */
  function resized() {
    history = [];
  }

  /** Draws the markers + status. Expects a top-left origin (caller translates in WEBGL). */
  function draw(p) {
    const w = p.width, h = p.height;
    p.push();
    p.noStroke();
    for (const mk of layout(w, h)) {
      const grid = bitCache[mk.id] || (bitCache[mk.id] = bits(mk.id));
      const n = grid.length;
      const u = mk.size / (n + 4); // 1 white quiet unit, 1 black border unit, n bits, border, quiet
      p.fill(255);
      p.rect(mk.x, mk.y, mk.size, mk.size);
      p.fill(0);
      p.rect(mk.x + u, mk.y + u, mk.size - 2 * u, mk.size - 2 * u);
      p.fill(255);
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          if (grid[y][x]) p.rect(mk.x + (x + 2) * u, mk.y + (y + 2) * u, u + 0.5, u + 0.5);
        }
      }
      // feedback bar under/over the marker (outside the quiet zone)
      const ok = state === "done" || seen[mk.id];
      p.fill(ok ? p.color(0, 200, 90) : p.color(90));
      const barY = mk.y < h / 2 ? mk.y + mk.size + u : mk.y - 2 * u;
      p.rect(mk.x, barY, mk.size, u);
    }

    const found = cfg.ids.filter((id) => seen[id]).length;
    let line1, line2;
    if (state === "starting") line1 = "Starting camera… (allow camera access in the browser)";
    else if (state === "searching") line1 = `Camera calibration – markers seen: ${found}/${cfg.ids.length}`;
    else if (state === "done") line1 = "Calibrated ✓";
    else if (state === "error") line1 = message;
    line2 = state === "done" ? "" : message && state !== "error" ? message : "Enter: skip   b: restart   f: fullscreen (do this before calibrating)";

    p.fill(state === "error" ? p.color(255, 90, 90) : 255);
    p.textAlign(p.CENTER, p.CENTER);
    p.textSize(Math.max(16, Math.min(w, h) * 0.03));
    p.text(line1, w / 2, h / 2 - 20);
    p.fill(160);
    p.textSize(Math.max(12, Math.min(w, h) * 0.018));
    p.text(line2, w / 2, h / 2 + 24);
    p.pop();
  }

  /** Small JPEG of the camera view with detected markers outlined (for the control window). */
  function snapshot(maxWidth = 360) {
    if (!video || video.readyState < 2 || !video.videoWidth) return null;
    const w = Math.min(maxWidth, video.videoWidth);
    const h = Math.round((w * video.videoHeight) / video.videoWidth);
    previewCanvas = previewCanvas || document.createElement("canvas");
    previewCanvas.width = w;
    previewCanvas.height = h;
    const g = previewCanvas.getContext("2d");
    g.drawImage(video, 0, 0, w, h);
    g.lineWidth = 3;
    for (const mk of lastMarkers) {
      g.strokeStyle = mk.wanted ? "#2ecc71" : "#e67e22";
      g.beginPath();
      mk.corners.forEach((c, i) => (i ? g.lineTo(c.x * w, c.y * h) : g.moveTo(c.x * w, c.y * h)));
      g.closePath();
      g.stroke();
    }
    return previewCanvas.toDataURL("image/jpeg", 0.6);
  }

  /** Summary for the control window. */
  function status() {
    return {
      state,
      message,
      found: cfg.ids.filter((id) => seen[id]).length,
      total: cfg.ids.length,
      calibratedAt: result ? result.createdAt : null,
    };
  }

  const toCanvas = (pt, w, h) => ({ x: pt.x * w, y: pt.y * h });
  const fromCanvas = (pt, w, h) => ({ x: pt.x / w, y: pt.y / h });

  function camToProj(u, v) {
    return result ? Homography.apply(result.camToProj, u, v) : null;
  }
  function projToCam(x, y) {
    return result ? Homography.apply(result.projToCam, x, y) : null;
  }
  function screenInCamera() {
    if (!result) return null;
    return [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => projToCam(x, y));
  }

  return {
    start, stop, update, draw, resized, isActive, snapshot, status,
    get state() { return state; },
    get result() { return result; },
    camToProj, projToCam, screenInCamera, toCanvas, fromCanvas,
  };
})();
