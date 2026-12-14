// Snapping while adjusting shapes (setup mode).
//
// - Dragging a point (corner / polygon point / curve anchor): if it comes within
//   CONFIG.snap.distance of a point of ANOTHER shape it lands exactly on it, so neighbouring
//   shapes share corners. Otherwise, if it is almost level or plumb with any other point
//   (also of its own shape), it is lined up and a guide line is drawn.
// - Dragging a whole shape: if one of its points comes close to a point of another shape,
//   the shape is shifted so they meet exactly.
// Hold Alt while dragging to place freely.
//
// p5.mapper moves the dragged item to the mouse after each frame (a "post" hook), so we
// correct it at the start of every frame, before anything is drawn. When the mouse is
// released the last correction is the one that stays.
const Snapping = (() => {
  let enabled = CONFIG.snap.enabled;
  let target = null; // { x, y } point snapped to (centred coords), for the ring
  let guides = [];   // [{ x } | { y }] guide lines, centred coords
  let altHeld = false;

  function update(pMapper, shapes) {
    target = null;
    guides = [];
    const dragged = pMapper.dragged;
    // On the frame the mouse is released, use the Alt state from while it was held: letting
    // go of both at once must still count as "Alt held".
    const alt = mouseIsPressed ? keyIsDown(ALT) : altHeld;
    altHeld = alt;
    if (!enabled || !dragged || alt) return;

    const shapeOf = (map) => shapes.find((s) => s.map === map);
    const whole = shapes.find((s) => s.map === dragged);
    if (whole) return snapShape(whole, shapes);

    // a point: MovePoint/MeshPoint have .parent, curve points have .parentPath
    const owner = dragged.parent || dragged.parentPath;
    const shape = owner && shapeOf(owner);
    if (!shape) return;
    const own = Wall.handles(shape).find((h) => h.pt === dragged);
    if (!own) return; // a curve handle (not an anchor): free
    snapPoint(shape, own, shapes);
  }

  function snapPoint(shape, own, shapes) {
    const others = shapes.filter((s) => s !== shape).flatMap(Wall.handles);
    const near = closest(others, own.x, own.y, CONFIG.snap.distance);
    let x = own.x, y = own.y;
    if (near) {
      x = near.x;
      y = near.y;
      target = near;
    } else {
      // line up with any other point, including the shape's own other corners. Points close
      // enough to merge with are skipped: lining up with them on both axes would put two
      // points of the same shape on top of each other.
      const all = shapes.flatMap(Wall.handles).filter(
        (h) => h.pt !== own.pt && Math.hypot(h.x - own.x, h.y - own.y) > CONFIG.snap.distance * 2
      );
      const ax = closestAxis(all, own.x, "x");
      const ay = closestAxis(all, own.y, "y");
      if (ax !== null) { x = ax; guides.push({ x }); }
      if (ay !== null) { y = ay; guides.push({ y }); }
    }
    if (x !== own.x || y !== own.y) movePoint(shape, own.pt, x - own.x, y - own.y);
  }

  function snapShape(shape, shapes) {
    const mine = Wall.handles(shape);
    const others = shapes.filter((s) => s !== shape).flatMap(Wall.handles);
    let best = null;
    for (const h of mine) {
      const near = closest(others, h.x, h.y, CONFIG.snap.distance);
      if (near) {
        const d = Math.hypot(near.x - h.x, near.y - h.y);
        if (!best || d < best.d) best = { d, dx: near.x - h.x, dy: near.y - h.y, near };
      }
    }
    if (!best) return;
    shape.map.x += best.dx;
    shape.map.y += best.dy;
    target = best.near;
  }

  function movePoint(shape, pt, dx, dy) {
    if (shape.kind === "bezier") {
      // an anchor carries its two handles along, like p5.mapper does when dragging it
      const pts = shape.map.points;
      const i = pts.indexOf(pt);
      for (const j of [i - 1, i, i + 1]) pts[(j + pts.length) % pts.length].pos.add(dx, dy);
    } else {
      pt.x += dx;
      pt.y += dy;
      if (shape.kind === "quad") shape.map.calculateMesh();
    }
  }

  function closest(list, x, y, max) {
    let best = null, bestD = max;
    for (const h of list) {
      const d = Math.hypot(h.x - x, h.y - y);
      if (d <= bestD) { best = h; bestD = d; }
    }
    return best;
  }

  function closestAxis(list, v, axis) {
    let best = null, bestD = CONFIG.snap.alignDistance;
    for (const h of list) {
      const d = Math.abs(h[axis] - v);
      if (d <= bestD) { best = h[axis]; bestD = d; }
    }
    return best;
  }

  /** Ring on the snapped point and guide lines. Call inside draw() (WEBGL, centred origin). */
  function draw() {
    if (!target && !guides.length) return;
    push();
    translate(0, 0, 4);
    noFill();
    stroke(0, 230, 255);
    strokeWeight(1.5);
    for (const g of guides) {
      if (g.x !== undefined) line(g.x, -height / 2, g.x, height / 2);
      else line(-width / 2, g.y, width / 2, g.y);
    }
    if (target) {
      strokeWeight(3);
      circle(target.x, target.y, 26);
    }
    pop();
  }

  return {
    update, draw,
    get enabled() { return enabled; },
    set enabled(on) { enabled = !!on; },
  };
})();
