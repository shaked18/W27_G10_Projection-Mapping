// Geometry of the shapes on the wall, in projector canvas pixels (origin top-left).
// p5.mapper keeps points relative to each shape and the WEBGL origin in the centre;
// everything here converts to plain canvas pixels so games and snapping can share it.
const Wall = (() => {
  /** The draggable points of a shape: { x, y } in centred WEBGL coordinates + the mapper object. */
  function handles(shape) {
    const m = shape.map;
    switch (shape.kind) {
      case "quad":
      case "tri":
        return m.controlPoints.map((pt) => ({ x: m.x + pt.x, y: m.y + pt.y, pt, owner: m }));
      case "poly":
        return m.points.map((pt) => ({ x: m.x + pt.x, y: m.y + pt.y, pt, owner: m }));
      case "bezier": // anchors only (every 3rd point); the handles in between don't snap
        return m.points
          .filter((_, i) => i % 3 === 0)
          .map((pt) => ({ x: m.x + pt.pos.x, y: m.y + pt.pos.y, pt, owner: m }));
    }
    return [];
  }

  /** Outline polygon of a shape in canvas pixels. */
  function outline(shape) {
    const m = shape.map;
    const cx = width / 2 + m.x;
    const cy = height / 2 + m.y;
    let pts;
    if (shape.kind === "quad") pts = m.controlPoints;                    // TL, TR, BR, BL
    else if (shape.kind === "tri") pts = [m.controlPoints[0], m.controlPoints[2], m.controlPoints[1]]; // top, BR, BL
    else if (shape.kind === "poly") pts = m.points;
    else pts = m.getPolyline();                                           // bezier: sampled curve
    return pts.map((p) => ({ x: cx + p.x, y: cy + p.y }));
  }

  /** Even-odd point-in-polygon test. */
  function contains(poly, x, y) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }

  function bounds(poly) {
    const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }

  function area(poly) {
    let a = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += (poly[j].x + poly[i].x) * (poly[j].y - poly[i].y);
    return Math.abs(a / 2);
  }

  /**
   * For a rectangle (quad) shape: converts canvas pixels into the shape's own flat
   * coordinates, u/v = 0..1 from its top-left to bottom-right corner (perspective undone).
   * Returns { toUnit(x, y), fromUnit(u, v) }.
   */
  function quadFrame(shape) {
    const corners = typeof shape.outline === "function" ? shape.outline() : outline(shape); // game view or raw shape
    const unit = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
    const H = Homography.fromPoints(corners, unit);
    const Hinv = H && Homography.invert(H);
    return {
      toUnit: (x, y) => Homography.apply(H, x, y),
      fromUnit: (u, v) => Homography.apply(Hinv, u, v),
    };
  }

  /** Keeps only the pixels of layer g that fall inside the given outlines (canvas pixels). */
  function mask(g, outlines) {
    const ctx = g.drawingContext;
    ctx.save();
    ctx.globalCompositeOperation = "destination-in";
    ctx.beginPath();
    for (const poly of outlines) {
      poly.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
    }
    ctx.fillStyle = "#fff";
    ctx.fill("nonzero");
    ctx.restore();
  }

  return { handles, outline, contains, bounds, area, quadFrame, mask };
})();
