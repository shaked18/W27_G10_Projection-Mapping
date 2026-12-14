// Draw mode: draw on the shapes with the smart pen (or the mouse on the projector screen).
//
// Roles:  Canvas   – you can draw on it; a line stays inside the shape it started on
//         Tool bar – a Rectangle showing the draw bar (colours, sizes, eraser, undo, clear);
//                    touch a button with the pen to pick it
//         Off
// The pen's tip position comes from the USB camera (marker on the pen, src/pen/pen.js), and
// touching comes from the ESP32 in the pen. The drawing is kept when you stop and start again.

// Drawing + tools, kept between runs and changed from the control window too.
const DrawBoard = (() => {
  const COLOURS = ["#ffffff", "#ff3b3b", "#ff9f1c", "#ffe14d", "#3ddc63", "#2ec8ff", "#4f6bff", "#c45bff"];
  const SIZES = [4, 8, 16, 32];
  const BOARDS = { black: "#000000", dark: "#262626", white: "#f2f2f2" };
  const tool = { color: COLOURS[0], size: SIZES[1], eraser: false, board: "dark" };
  let strokes = [];   // { uid, color, size, eraser, pts: [{x, y}] in 0..1 of the canvas }
  let version = 0;    // bumped when the drawing must be rebuilt (undo, clear, resize)
  const listeners = [];
  const changed = () => listeners.forEach((fn) => fn());

  function setTool(patch) {
    if (COLOURS.includes(patch.color)) { tool.color = patch.color; tool.eraser = false; }
    if (SIZES.includes(+patch.size)) tool.size = +patch.size;
    if ("eraser" in patch) tool.eraser = !!patch.eraser;
    if (patch.board in BOARDS) tool.board = patch.board;
    changed();
  }
  function undo() {
    if (strokes.pop()) { version++; changed(); }
  }
  function clear() {
    strokes = [];
    version++;
    changed();
  }
  function add(stroke) {
    strokes.push(stroke);
    changed();
  }
  const state = () => ({ ...tool, strokes: strokes.length, colours: COLOURS, sizes: SIZES, boards: Object.keys(BOARDS) });

  return {
    COLOURS, SIZES, BOARDS, tool, setTool, undo, clear, add, state, onChange: (fn) => listeners.push(fn),
    get strokes() { return strokes; },
    get version() { return version; },
  };
})();

// The projected draw bar: buttons, layout and picture (used while drawing and in setup).
const DrawBar = (() => {
  const BUTTONS = [
    ...DrawBoard.COLOURS.map((c) => ({ kind: "color", value: c })),
    ...DrawBoard.SIZES.map((s) => ({ kind: "size", value: s })),
    { kind: "eraser" }, { kind: "undo" }, { kind: "clear" },
  ];
  // picture size with the bar's real proportions (from its corners on the wall)
  function size(shape) {
    const o = shape.outline();
    const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const w = (d(o[0], o[1]) + d(o[3], o[2])) / 2, h = (d(o[0], o[3]) + d(o[1], o[2])) / 2;
    const k = 1200 / Math.max(w, h, 1);
    return { w: Math.max(60, Math.round(w * k)), h: Math.max(60, Math.round(h * k)) };
  }
  // buttons in a grid that fits the bar's shape: 1 row if it is long, more if it is squarer
  function grid(w, h) {
    let best = null;
    for (let rows = 1; rows <= BUTTONS.length; rows++) {
      const cols = Math.ceil(BUTTONS.length / rows);
      const cell = Math.min(w / cols, h / rows);
      if (!best || cell > best.cell) best = { rows, cols, cell };
    }
    return { ...best, ox: (w - best.cols * best.cell) / 2, oy: (h - best.rows * best.cell) / 2 };
  }
  function draw(g, w, h, hover = -1, flash = { i: -1, t: 0 }) {
    const t = DrawBoard.tool;
    const gr = grid(w, h);
    g.background(28);
    g.noFill();
    g.stroke(90);
    g.strokeWeight(4);
    g.rect(2, 2, w - 4, h - 4, 10);
    BUTTONS.forEach((b, i) => {
      const cx = gr.ox + (i % gr.cols + 0.5) * gr.cell, cy = gr.oy + (Math.floor(i / gr.cols) + 0.5) * gr.cell;
      const r = gr.cell * 0.36;
      const selected = (b.kind === "color" && !t.eraser && t.color === b.value) || (b.kind === "size" && t.size === b.value) || (b.kind === "eraser" && t.eraser);
      g.noStroke();
      g.fill(flash.i === i && flash.t > 0 ? 120 : hover === i ? 70 : 45);
      g.rect(cx - gr.cell * 0.45, cy - gr.cell * 0.45, gr.cell * 0.9, gr.cell * 0.9, gr.cell * 0.15);
      if (selected) {
        g.noFill();
        g.stroke(255);
        g.strokeWeight(Math.max(3, gr.cell * 0.06));
        g.rect(cx - gr.cell * 0.45, cy - gr.cell * 0.45, gr.cell * 0.9, gr.cell * 0.9, gr.cell * 0.15);
      }
      g.noStroke();
      if (b.kind === "color") {
        g.fill(b.value);
        g.circle(cx, cy, r * 2);
      } else if (b.kind === "size") {
        g.fill(t.eraser ? 200 : t.color);
        g.circle(cx, cy, Math.max(4, (b.value / 32) * r * 2));
      } else {
        g.fill(230);
        g.textAlign(g.CENTER, g.CENTER);
        g.textSize(gr.cell * 0.2);
        g.text({ eraser: "Eraser", undo: "Undo", clear: "Clear" }[b.kind], cx, cy);
      }
    });
  }
  return { BUTTONS, size, grid, draw };
})();

GameRegistry.register({
  id: "draw",
  name: "Draw (smart pen)",
  description: "Draw on the Canvas shapes with the smart pen; touch the projected Tool bar to change colour or size.",
  help: "Pen or mouse: draw · tool bar: colour, size, eraser, undo, clear",
  liveRoles: true,
  roles: [
    { id: "canvas", label: "Canvas", color: "#ffd23c" },
    { id: "toolbar", label: "Tool bar", color: "#4fc3f7" },
    { id: "off", label: "Off", color: "#555555" },
  ],

  // The tool bar is a must: choosing Draw adds a "Tool bar" rectangle along the bottom of the
  // biggest canvas if there is none (also when it was removed). Drag its corners to adjust it.
  ensureShapes(api) {
    if (api.shapes.some((s) => s.role === "toolbar")) return;
    const canvases = api.shapes.filter((s) => s.role === "canvas").map((s) => s.outline());
    canvases.sort((a, b) => Wall.area(b) - Wall.area(a));
    const b = canvases.length ? Wall.bounds(canvases[0]) : { x: width * 0.1, y: height * 0.1, w: width * 0.8, h: height * 0.8 };
    const w = b.w * 0.9;
    const h = Math.max(40, Math.min(b.h * 0.2, w / 12)); // 15 buttons in one row
    api.addRect("Tool bar", { draw: "toolbar" }, { x: b.x + (b.w - w) / 2, y: b.y + b.h - h - b.h * 0.03, w, h });
  },

  // Setup: the tool bar shows its real buttons, so it can be sized and placed (drag its corners).
  drawSetup(shape, surface) {
    if (shape.role !== "toolbar" || shape.kind !== "quad") return false;
    const { w, h } = DrawBar.size(shape);
    const g = surface(w, h);
    DrawBar.draw(g, w, h);
    g.noFill();
    g.stroke("#4fc3f7");
    g.strokeWeight(6);
    g.rect(3, 3, w - 6, h - 6, 10);
    return true;
  },

  validate(shapes) {
    if (!shapes.some((s) => s.role === "canvas")) return "Give at least one shape the role Canvas.";
    const bars = shapes.filter((s) => s.role === "toolbar");
    if (!bars.length) return "The Tool bar is missing.";
    if (bars.length > 1) return "Only one shape can be the Tool bar.";
    if (bars.length && bars[0].kind !== "quad") return "The Tool bar must be a Rectangle.";
    return null;
  },

  create(ctx) {
    Pen.start(); // usually already running (the Draw card shows the pen status in setup)
    let ink = document.createElement("canvas");
    let inkCtx = ink.getContext("2d");
    let builtVersion = -1;
    let builtSize = "";
    let current = null;      // stroke being drawn
    let wasDown = false;
    let gesture = null;      // "draw" | "tap" | "none" while pressed
    let lastPointAt = 0;
    let cursor = null;       // { x, y, down } in canvas px
    let hover = -1;          // tool bar button under the pen
    let flash = { i: -1, t: 0 };

    const canvases = () => ctx.shapes.filter((s) => s.role === "canvas");
    const toolbarShape = () => ctx.shapes.find((s) => s.role === "toolbar" && s.kind === "quad") || null;
    const shapeAt = (x, y) => canvases().find((s) => Wall.contains(s.outline(), x, y)) || null;

    // ---------- tool bar ----------
    const BUTTONS = DrawBar.BUTTONS;
    const barSize = DrawBar.size;
    const barGrid = DrawBar.grid;
    function buttonAt(x, y) {
      const bar = toolbarShape();
      if (!bar || !Wall.contains(bar.outline(), x, y)) return -1;
      const u = Wall.quadFrame(bar).toUnit(x, y);
      const { w, h } = barSize(bar);
      const g = barGrid(w, h);
      const c = Math.floor((u.x * w - g.ox) / g.cell), r = Math.floor((u.y * h - g.oy) / g.cell);
      if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) return -2; // on the bar, between buttons
      const i = r * g.cols + c;
      return i < BUTTONS.length ? i : -2;
    }
    function press(i) {
      const b = BUTTONS[i];
      if (!b) return;
      flash = { i, t: 0.3 };
      if (b.kind === "color") DrawBoard.setTool({ color: b.value });
      else if (b.kind === "size") DrawBoard.setTool({ size: b.value });
      else if (b.kind === "eraser") DrawBoard.setTool({ eraser: !DrawBoard.tool.eraser });
      else if (b.kind === "undo") DrawBoard.undo();
      else if (b.kind === "clear") DrawBoard.clear();
    }
    const drawBar = (g, w, h) => DrawBar.draw(g, w, h, hover, flash);

    // ---------- ink ----------
    function clipTo(c, shape) {
      const o = shape.outline();
      c.beginPath();
      o.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
      c.closePath();
      c.clip();
    }
    // everything except the tool bar (the bar sits on top of the canvas)
    function clipOutBar(c) {
      const bar = toolbarShape();
      if (!bar) return;
      c.beginPath();
      c.rect(0, 0, c.canvas.width, c.canvas.height);
      bar.outline().forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
      c.closePath();
      c.clip("evenodd");
    }

    function strokePath(c, s, from) {
      const shape = canvases().find((x) => x.uid === s.uid);
      if (!shape || !s.pts.length) return;
      const W = ink.width, H = ink.height;
      c.save();
      clipTo(c, shape);
      clipOutBar(c);
      c.globalCompositeOperation = s.eraser ? "destination-out" : "source-over";
      c.strokeStyle = s.color;
      c.fillStyle = s.color;
      c.lineWidth = s.size;
      c.lineCap = c.lineJoin = "round";
      const pts = s.pts.slice(Math.max(0, from - 1));
      if (pts.length === 1) {
        c.beginPath();
        c.arc(pts[0].x * W, pts[0].y * H, s.size / 2, 0, Math.PI * 2);
        c.fill();
      } else {
        c.beginPath();
        pts.forEach((p, i) => (i ? c.lineTo(p.x * W, p.y * H) : c.moveTo(p.x * W, p.y * H)));
        c.stroke();
      }
      c.restore();
    }
    function rebuildInk() {
      if (ink.width !== width || ink.height !== height) { ink.width = width; ink.height = height; }
      inkCtx.clearRect(0, 0, ink.width, ink.height);
      for (const s of DrawBoard.strokes) strokePath(inkCtx, s, 0);
      builtVersion = DrawBoard.version;
      builtSize = `${width}x${height}`;
    }

    // ---------- input ----------
    function input() {
      const ps = Pen.state();
      const penDown = Pen.takeTap() || ps.down;
      const m = ctx.mouse();
      if (m.down) return { x: m.x, y: m.y, down: true };           // mouse on the projector screen
      if (penDown || ps.pos) return ps.pos ? { x: ps.pos.x, y: ps.pos.y, down: penDown } : { down: penDown, lost: true };
      return { x: m.x, y: m.y, down: false, mouse: true };
    }

    function step() {
      const now = performance.now();
      const p = input();
      cursor = p.lost || p.mouse ? null : { x: p.x, y: p.y, down: p.down };
      hover = p.lost ? -1 : buttonAt(p.x, p.y);
      if (p.down && !wasDown) {
        // pen/mouse goes down: a tool bar button, or the start of a line on a canvas
        if (p.lost) gesture = "none";
        else if (hover >= 0 || hover === -2) { gesture = "tap"; if (hover >= 0) press(hover); }
        else {
          const shape = shapeAt(p.x, p.y);
          gesture = shape ? "draw" : "none";
          if (shape) startStroke(shape, p, now);
        }
      } else if (p.down && gesture === "draw") {
        if (p.lost) {
          if (now - lastPointAt > Pen.state().lostMs) current = null; // don't join across a long gap
        } else if (!current) {
          const shape = shapeAt(p.x, p.y);
          if (shape) startStroke(shape, p, now);
        } else {
          const last = current.pts[current.pts.length - 1];
          const q = { x: p.x / width, y: p.y / height };
          if (Math.hypot((q.x - last.x) * width, (q.y - last.y) * height) >= 1.5) {
            current.pts.push(q);
            strokePath(inkCtx, current, current.pts.length - 1);
          }
          lastPointAt = now;
        }
      } else if (!p.down) {
        current = null;
        gesture = null;
      }
      wasDown = p.down;
    }

    function startStroke(shape, p, now) {
      const t = DrawBoard.tool;
      current = { uid: shape.uid, color: t.color, size: t.size, eraser: t.eraser, pts: [{ x: p.x / width, y: p.y / height }] };
      DrawBoard.add(current);
      strokePath(inkCtx, current, 0);
      lastPointAt = now;
    }

    rebuildInk();

    return {
      update(dt) {
        flash.t = Math.max(0, flash.t - dt);
        if (builtVersion !== DrawBoard.version || builtSize !== `${width}x${height}`) rebuildInk();
        step();
      },

      draw(out) {
        const shapes = canvases();
        const bar = toolbarShape();
        if (bar) {
          const { w, h } = barSize(bar);
          drawBar(out.surface(bar, w, h), w, h);
        }
        const g = out.wall(bar ? [...shapes, bar] : shapes);
        const c = g.drawingContext;
        c.save();
        clipOutBar(c); // the bar's own picture (a surface) shows through here
        c.fillStyle = DrawBoard.BOARDS[DrawBoard.tool.board];
        c.strokeStyle = "rgba(200,200,200,0.6)";
        c.lineWidth = 6;
        for (const s of shapes) {
          const o = s.outline();
          c.beginPath();
          o.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
          c.closePath();
          c.fill();
          c.stroke();
        }
        c.drawImage(ink, 0, 0);
        c.restore();
        c.save();
        if (cursor) {
          const t = DrawBoard.tool;
          c.lineWidth = 3;
          c.strokeStyle = t.eraser ? "#ffffff" : t.color;
          c.beginPath();
          c.arc(cursor.x, cursor.y, Math.max(6, t.size / 2 + 4), 0, Math.PI * 2);
          c.stroke();
          if (cursor.down) {
            c.fillStyle = t.eraser ? "rgba(255,255,255,0.4)" : t.color;
            c.beginPath();
            c.arc(cursor.x, cursor.y, Math.max(3, t.size / 2), 0, Math.PI * 2);
            c.fill();
          }
        }
        c.restore();
      },

      // for tests / the console
      debug: () => ({ strokes: DrawBoard.strokes.length, current: current && current.pts.length, gesture, hover, cursor }),

      onKey(key, down) {
        if (!down) return;
        if (key === "z") DrawBoard.undo();
      },

      dispose() {},
    };
  },
});

/** PNG of the drawing as it is projected (canvases + ink), for "Save picture". */
DrawBoard.snapshot = function snapshot(shapes) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const g = c.getContext("2d");
  g.fillStyle = "#000";
  g.fillRect(0, 0, c.width, c.height);
  const canvases = shapes.filter((s) => s.role === "canvas");
  g.fillStyle = DrawBoard.BOARDS[DrawBoard.tool.board];
  for (const s of canvases) {
    const o = s.outline();
    g.beginPath();
    o.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    g.closePath();
    g.fill();
  }
  const ink = document.createElement("canvas");
  ink.width = c.width;
  ink.height = c.height;
  const ic = ink.getContext("2d");
  for (const s of DrawBoard.strokes) {
    const shape = canvases.find((x) => x.uid === s.uid);
    if (!shape) continue;
    ic.save();
    const o = shape.outline();
    ic.beginPath();
    o.forEach((p, i) => (i ? ic.lineTo(p.x, p.y) : ic.moveTo(p.x, p.y)));
    ic.closePath();
    ic.clip();
    ic.globalCompositeOperation = s.eraser ? "destination-out" : "source-over";
    ic.strokeStyle = ic.fillStyle = s.color;
    ic.lineWidth = s.size;
    ic.lineCap = ic.lineJoin = "round";
    ic.beginPath();
    s.pts.forEach((p, i) => (i ? ic.lineTo(p.x * c.width, p.y * c.height) : ic.moveTo(p.x * c.width, p.y * c.height)));
    if (s.pts.length === 1) ic.lineTo(s.pts[0].x * c.width + 0.01, s.pts[0].y * c.height);
    ic.stroke();
    ic.restore();
  }
  g.drawImage(ink, 0, 0);
  return c.toDataURL("image/png");
};
