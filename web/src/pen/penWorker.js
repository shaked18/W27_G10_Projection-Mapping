// Background thread for the smart pen: finds the pen marker in a camera frame and computes the
// tip, so the projection keeps drawing smoothly while a frame is analysed (src/pen/pen.js).
//   in:  { frame: ImageBitmap, offsets, size, measured }
//   out: { tip: {x, y} | null, corners, others: [[{x, y}]], w, h, ms }
importScripts("../../vendor/aruco/cv.js", "../../vendor/aruco/aruco.js", "penGeometry.js");
AR.DICTIONARIES.ARUCO_4X4_50 = ARUCO_4X4_50;

let detector = null;
let canvas = null;
let ctx = null;

onmessage = ({ data }) => {
  const t0 = performance.now();
  const { frame, offsets, size, measured, dictionary } = data;
  detector = detector || new AR.Detector({ dictionaryName: dictionary });
  const w = frame.width, h = frame.height;
  if (!canvas || canvas.width !== w || canvas.height !== h) {
    canvas = new OffscreenCanvas(w, h);
    ctx = canvas.getContext("2d", { willReadFrequently: true });
  }
  ctx.drawImage(frame, 0, 0);
  frame.close();
  const found = detector.detect(ctx.getImageData(0, 0, w, h));
  const pens = found.filter((m) => m.id in offsets);
  for (const m of pens) m.corners = PenGeometry.refineCorners(detector.grey, m.corners);
  const K = PenGeometry.intrinsics(w, h, measured || null);
  const tip = PenGeometry.findTip(pens, offsets, size, K);
  postMessage({
    tip: tip && { x: tip.x, y: tip.y },
    corners: tip ? tip.corners : null,
    others: found.filter((m) => !(m.id in offsets)).map((m) => m.corners),
    w, h,
    ms: performance.now() - t0,
  });
};
