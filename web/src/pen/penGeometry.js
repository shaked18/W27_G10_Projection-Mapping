// Smart pen geometry: where is the pen's tip, from the ArUco marker on its back end.
// Same idea as legacy/python-opencv/src/aruco_localizer.py (Shaked's version with OpenCV):
//   marker corners -> marker pose -> tip offset (pen_config) -> tip in camera pixels.
// Here the pose comes from the homography between the flat marker and its image
// (planar pose: H ~ K [r1 r2 t]), so it needs no OpenCV. No DOM: also runs in Node tests.

// OpenCV DICT_4X4_50 (the dictionary of the printed pen marker), in js-aruco2's format:
// inner 4x4 bits row by row, white = 1. Generated with cv2.aruco.generateImageMarker.
// tau 1 = exact match only, like OpenCV's default detector.
const ARUCO_4X4_50 = {
  nBits: 16,
  tau: 1,
  codeList: [
    0xb532, 0x0f9a, 0x332d, 0x9946, 0x549e, 0x79cd, 0x9e2e, 0xc4f2, 0xfeda, 0xcf56,
    0xf991, 0x11a7, 0x0eb7, 0x2a0f, 0x24b1, 0x263e, 0x4665, 0x6600, 0x6c5e, 0x76af,
    0x868b, 0xb02b, 0xccd5, 0xdd82, 0xfe47, 0x9471, 0xace4, 0xa554, 0x2123, 0x346f,
    0x4415, 0x57b2, 0x9ecf, 0xf0cb, 0x08ae, 0x0929, 0x1875, 0x04ff, 0x0df6, 0x1c5a,
    0x1718, 0x2a28, 0x328c, 0x38b2, 0x24e8, 0x2eeb, 0x2d3f, 0x4b64, 0x502e, 0x5013,
  ],
};

const PenGeometry = (() => {
  /** Camera matrix: measured ({fx, fy, cx, cy} at size {width, height}) or a rough guess. */
  function intrinsics(camW, camH, measured) {
    if (!measured) return { fx: camW, fy: camW, cx: camW / 2, cy: camH / 2 }; // same guess as the Python code
    const sx = camW / measured.width, sy = camH / measured.height;
    return { fx: measured.fx * sx, fy: measured.fy * sy, cx: measured.cx * sx, cy: measured.cy * sy };
  }

  // Homography (row-major 3x3) mapping src[i] -> dst[i] for exactly 4 points (DLT, h8 = 1).
  function homography4(src, dst) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const { x, y } = src[i], { x: u, y: v } = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const n = 8;
    const M = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-12) return null;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = c + 1; r < n; r++) {
        const f = M[r][c] / M[c][c];
        for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    const h = new Array(n).fill(0);
    for (let r = n - 1; r >= 0; r--) {
      let s = M[r][n];
      for (let k = r + 1; k < n; k++) s -= M[r][k] * h[k];
      h[r] = s / M[r][r];
    }
    return [...h, 1];
  }

  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => Math.hypot(a[0], a[1], a[2]);
  const scale = (a, k) => a.map((v) => v * k);

  /**
   * Pose of a square marker of side `size` (metres) from its 4 image corners (camera pixels,
   * order top-left, top-right, bottom-right, bottom-left as detected).
   * Marker axes like pen_config.py: x = right, y = up, z = out of the marker towards the camera.
   * Returns { R: [r1, r2, r3] (columns), t } or null.
   */
  function pose(corners, size, K) {
    const h = size / 2;
    const obj = [{ x: -h, y: h }, { x: h, y: h }, { x: h, y: -h }, { x: -h, y: -h }];
    // normalised image coordinates (K^-1 applied), so H = [r1 r2 t] up to scale
    const img = corners.map((c) => ({ x: (c.x - K.cx) / K.fx, y: (c.y - K.cy) / K.fy }));
    const H = homography4(obj, img);
    if (!H) return null;
    const c1 = [H[0], H[3], H[6]], c2 = [H[1], H[4], H[7]], c3 = [H[2], H[5], H[8]];
    let k = 2 / (norm(c1) + norm(c2));
    if (c3[2] * k < 0) k = -k; // the marker is in front of the camera (z > 0)
    let r1 = scale(c1, k), r2 = scale(c2, k);
    const t = scale(c3, k);
    // make the rotation orthonormal (r1, r2 are only approximately perpendicular)
    r1 = scale(r1, 1 / norm(r1));
    let r3 = cross(r1, r2);
    r3 = scale(r3, 1 / norm(r3));
    r2 = cross(r3, r1);
    return { R: [r1, r2, r3], t };
  }

  /** Camera pixel of a point given in marker coordinates (metres), or null if behind the camera. */
  function project(p, P, K) {
    const [r1, r2, r3] = P.R;
    const X = r1[0] * p[0] + r2[0] * p[1] + r3[0] * p[2] + P.t[0];
    const Y = r1[1] * p[0] + r2[1] * p[1] + r3[1] * p[2] + P.t[1];
    const Z = r1[2] * p[0] + r2[2] * p[1] + r3[2] * p[2] + P.t[2];
    if (Z <= 1e-6) return null;
    return { x: K.fx * (X / Z) + K.cx, y: K.fy * (Y / Z) + K.cy };
  }

  /**
   * Tip of the pen in camera pixels.
   * markers: [{ id, corners: [{x, y}] (camera pixels) }]; offsets: { id: [x, y, z] metres }.
   * Uses the biggest pen marker in view (most reliable), as the Python version does.
   */
  function findTip(markers, offsets, size, K) {
    let best = null;
    for (const m of markers) {
      if (!(m.id in offsets)) continue;
      const c = m.corners;
      const area = Math.abs((c[0].x - c[2].x) * (c[1].y - c[3].y) - (c[1].x - c[3].x) * (c[0].y - c[2].y)) / 2;
      if (!best || area > best.area) best = { m, area };
    }
    if (!best) return null;
    const P = pose(best.m.corners, size, K);
    if (!P) return null;
    const tip = project(offsets[best.m.id], P, K);
    return tip && { ...tip, id: best.m.id, corners: best.m.corners };
  }

  /**
   * Sub-pixel corners. js-aruco2 gives whole-pixel corners; the tip is far behind the marker
   * (17 cm vs 5 cm), so 1 px there becomes 10-50 px at the tip. Like OpenCV's corner
   * refinement (used by the Python version): along each side, find the black/white edge to a
   * fraction of a pixel, fit a straight line through those points, intersect neighbouring lines.
   * grey = { width, height, data } (one byte per pixel), e.g. js-aruco2's detector.grey.
   */
  function refineCorners(grey, corners) {
    const { width: w, height: h, data } = grey;
    const at = (x, y) => {
      if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) return null;
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * w + x0;
      return (data[i] * (1 - fx) + data[i + 1] * fx) * (1 - fy) + (data[i + w] * (1 - fx) + data[i + w + 1] * fx) * fy;
    };
    const lines = [];
    for (let s = 0; s < 4; s++) {
      const a = corners[s], b = corners[(s + 1) % 4];
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 8) return corners;
      const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, n = { x: -d.y, y: d.x };
      const r = Math.max(2, Math.min(5, L / 20));     // search this far across the edge
      const N = Math.max(6, Math.min(40, Math.round(L / 3)));
      const pts = [];
      for (let k = 0; k < N; k++) {
        const t = 0.12 + (0.76 * k) / (N - 1);       // stay away from the corners
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        const prof = [];
        for (let o = -r; o <= r + 1e-9; o += 0.5) prof.push(at(p.x + n.x * o, p.y + n.y * o));
        if (prof.includes(null)) continue;
        let best = -1, bi = -1;
        for (let i = 1; i < prof.length - 1; i++) {
          const g = Math.abs(prof[i + 1] - prof[i - 1]);
          if (g > best) { best = g; bi = i; }
        }
        if (bi < 2 || bi > prof.length - 3 || best < 20) continue;
        // parabola through the gradient peak and its neighbours -> sub-sample position
        const g0 = Math.abs(prof[bi] - prof[bi - 2]), g1 = best, g2 = Math.abs(prof[bi + 2] - prof[bi]);
        const den = g0 - 2 * g1 + g2;
        const off = (bi + (den ? (0.5 * (g0 - g2)) / den : 0)) * 0.5 - r;
        pts.push({ x: p.x + n.x * off, y: p.y + n.y * off });
      }
      if (pts.length < 4) return corners;
      // least-squares line (principal direction through the mean)
      const mx = pts.reduce((s2, q) => s2 + q.x, 0) / pts.length, my = pts.reduce((s2, q) => s2 + q.y, 0) / pts.length;
      let sxx = 0, sxy = 0, syy = 0;
      for (const q of pts) { sxx += (q.x - mx) ** 2; sxy += (q.x - mx) * (q.y - my); syy += (q.y - my) ** 2; }
      const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      lines.push({ p: { x: mx, y: my }, d: { x: Math.cos(ang), y: Math.sin(ang) } });
    }
    const out = [];
    for (let i = 0; i < 4; i++) {
      const l1 = lines[(i + 3) % 4], l2 = lines[i];  // corner i is where side i-1 meets side i
      const den = l1.d.x * l2.d.y - l1.d.y * l2.d.x;
      if (Math.abs(den) < 1e-6) return corners;
      const t = ((l2.p.x - l1.p.x) * l2.d.y - (l2.p.y - l1.p.y) * l2.d.x) / den;
      const c = { x: l1.p.x + l1.d.x * t, y: l1.p.y + l1.d.y * t };
      if (Math.hypot(c.x - corners[i].x, c.y - corners[i].y) > 3) return corners; // refinement went wrong
      out.push(c);
    }
    return out;
  }

  return { intrinsics, pose, project, findTip, refineCorners };
})();

if (typeof module !== "undefined") module.exports = { PenGeometry, ARUCO_4X4_50 };
