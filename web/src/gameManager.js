// Shapes on the wall + the one active game.
//
// Modes:  "setup"   – shapes editable; each shape shows a card with its name and role
//         "playing" – the game runs (Start game); Stop returns to setup
//
// Each shape has a role per game (shape.roles[gameId]); unset roles come from the game's
// autoRoles() or its first role. Games draw into per-shape buffers (warped onto the shape)
// and/or one canvas-sized "wall" layer shown only inside chosen shapes.
const GameManager = (() => {
  let p = null;
  let pMapper = null;
  let shapes = [];       // from Surfaces.create + { pg } (setup card buffer)
  let mode = "setup";
  let gameId = "pulse";
  let instance = null;
  let ctxShapes = [];    // shapes as the running game sees them
  const held = new Set();
  const layers = new Map(); // "uid" -> p5.Graphics for out.surface()
  let wallLayer = null;
  let lastMouse = { x: 0, y: 0 };
  let clicked = false; // mouse went down since the last frame (a quick click between frames counts)
  const listeners = [];

  function init(pInst, mapper) {
    p = pInst;
    pMapper = mapper;
    p.canvas.addEventListener("pointerdown", () => (clicked = true));
  }

  let bulk = false; // clearing/loading many shapes: don't add required shapes in between
  const changed = () => listeners.forEach((fn) => fn());
  const onChange = (fn) => listeners.push(fn);
  const game = () => GameRegistry.get(gameId);

  // ---------- shapes ----------
  function addShape(spec) {
    const shape = Surfaces.create(pMapper, spec, shapes.length);
    shape.pg = p.createGraphics(shape.width, shape.height);
    shape.pg.pixelDensity(1);
    shapes.push(shape);
    changed();
    return shape;
  }

  function removeShape(uid) {
    const shape = byUid(uid);
    if (!shape) return;
    Surfaces.remove(pMapper, shape);
    // pg.remove() fails in p5 global mode (its owner is `window`), so drop the canvas directly.
    if (shape.pg.elt) shape.pg.elt.remove();
    dropLayer(uid);
    shapes = shapes.filter((s) => s !== shape);
    ensureShapes(); // e.g. the Draw tool bar can't be removed: a new one appears
    changed();
  }

  function clear() {
    bulk = true;
    for (const s of shapes.slice()) removeShape(s.uid);
    bulk = false;
  }

  /**
   * Some games need certain shapes (Draw: the tool bar). def.ensureShapes(api) adds them if
   * missing; api.addRect(name, roles, {x, y, w, h}) adds a rectangle at canvas pixels.
   */
  function ensureShapes() {
    const def = game();
    if (bulk || !def || !def.ensureShapes) return;
    bulk = true;
    try {
      def.ensureShapes({
        shapes: view(shapes, roles()),
        addRect(name, shapeRoles, r) {
          const shape = addShape({ kind: "quad", name, roles: shapeRoles });
          const m = shape.map;
          m.x = 0;
          m.y = 0;
          const pts = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]]; // TL TR BR BL
          pts.forEach(([x, y], i) => { m.controlPoints[i].x = x - p.width / 2; m.controlPoints[i].y = y - p.height / 2; });
          m.calculateMesh();
          return shape;
        },
      });
    } finally {
      bulk = false;
    }
  }

  function select(uid) {
    const shape = byUid(uid);
    pMapper.selected = shape ? shape.map : null;
    changed();
  }

  const byUid = (uid) => shapes.find((s) => s.uid === uid) || null;
  const selected = () => shapes.find((s) => s.map === pMapper.selected) || null;

  // ---------- game + roles ----------
  function setGame(id) {
    if (!GameRegistry.get(id) || mode === "playing") return;
    gameId = id;
    ensureShapes();
    changed();
  }

  function setRole(uid, role) {
    const shape = byUid(uid);
    if (!shape || !game().roles.some((r) => r.id === role)) return;
    shape.roles[gameId] = role;
    ensureShapes();
    changed();
  }

  /** The role of every shape in the active game: explicit, else auto, else the first role. */
  function roles() {
    const def = game();
    const explicit = {};
    for (const s of shapes) {
      const r = s.roles[gameId];
      if (def.roles.some((x) => x.id === r)) explicit[s.uid] = r;
    }
    const unset = shapes.filter((s) => !(s.uid in explicit));
    const auto = def.autoRoles ? def.autoRoles(view(unset, explicit), view(shapes, explicit)) : {};
    const out = {};
    for (const s of shapes) out[s.uid] = explicit[s.uid] || auto[s.uid] || def.roles[0].id;
    return out;
  }

  /** Colour of every shape: the game's own per-shape colour, else its role colour. */
  function colors() {
    const def = game();
    const r = roles();
    const own = def.shapeColors ? def.shapeColors(view(shapes, r)) || {} : {};
    const out = {};
    for (const s of shapes) {
      const role = def.roles.find((x) => x.id === r[s.uid]) || def.roles[0];
      out[s.uid] = own[s.uid] || role.color || "#4fc3f7";
    }
    return out;
  }

  // shapes as games see them
  function view(list, roleMap) {
    return list.map((s) => ({
      uid: s.uid, name: s.name, kind: s.kind, role: roleMap[s.uid],
      outline: () => Wall.outline(s),
    }));
  }

  /** null if the game can start, else a message for the control window. */
  function problem() {
    if (!shapes.length) return "Add a shape first.";
    const def = game();
    return def.validate ? def.validate(view(shapes, roles())) : null;
  }

  // ---------- mode ----------
  /** Start game. Returns null, or the reason it can't start. */
  function play() {
    ensureShapes();
    const err = problem();
    if (err) return err;
    ctxShapes = view(shapes, roles());
    held.clear();
    instance = game().create({
      shapes: ctxShapes,
      isDown: (key) => held.has(key),
      mouse: () => ({
        x: p.mouseX, y: p.mouseY, down: p.mouseIsPressed || clicked,
        moved: p.mouseX !== lastMouse.x || p.mouseY !== lastMouse.y,
      }),
      calibration: Calibration,
    });
    pMapper.selected = null;
    mode = "playing";
    changed();
    return null;
  }

  /** Stop game: back to setup. */
  function setup() {
    if (instance && instance.dispose) instance.dispose();
    instance = null;
    held.clear();
    mode = "setup";
    changed();
  }

  // ---------- frame ----------
  function updateAndDraw(dt) {
    if (mode === "playing" && instance) {
      if (game().liveRoles) {
        // roles may change while it runs (Media: pick another source for a shape)
        const r = roles();
        for (const cs of ctxShapes) cs.role = r[cs.uid];
      }
      instance.update(dt);
      drawGame();
      lastMouse = { x: p.mouseX, y: p.mouseY };
      clicked = false;
    } else {
      drawSetupCards();
    }
  }

  function drawGame() {
    const used = [];
    let wallShapes = null;
    const out = {
      surface(shape, w, h) {
        const s = byUid(shape.uid);
        if (!s) return null;
        const pg = layerFor(s, w, h);
        used.push([s, pg]);
        return pg;
      },
      wall(maskShapes) {
        if (!wallLayer || wallLayer.width !== p.width || wallLayer.height !== p.height) {
          if (wallLayer && wallLayer.elt) wallLayer.elt.remove();
          wallLayer = p.createGraphics(p.width, p.height);
          wallLayer.pixelDensity(1);
        }
        wallLayer.clear();
        wallShapes = maskShapes;
        return wallLayer;
      },
    };
    instance.draw(out);
    for (const [s, pg] of used) display(s, pg);
    if (wallShapes) {
      Wall.mask(wallLayer, wallShapes.map((s) => s.outline()));
      p.push();
      p.translate(0, 0, 1);
      p.image(wallLayer, -p.width / 2, -p.height / 2, p.width, p.height);
      p.pop();
    }
  }

  // a w x h buffer for a shape, kept between frames (cleared each time)
  function layerFor(s, w, h) {
    let pg = layers.get(s.uid);
    if (!pg || pg.width !== w || pg.height !== h) {
      dropLayer(s.uid);
      pg = p.createGraphics(w, h);
      pg.pixelDensity(1);
      layers.set(s.uid, pg);
    }
    pg.clear();
    return pg;
  }

  function dropLayer(uid) {
    const pg = layers.get(uid);
    if (pg && pg.elt) pg.elt.remove();
    layers.delete(uid);
  }

  // Setup: every shape shows its name and its role in the selected game.
  function drawSetupCards() {
    const def = game();
    const r = roles();
    const shapeCol = colors();
    for (const s of shapes) {
      // a game may show its own picture for a shape in setup (Draw: the real tool bar)
      if (def.drawSetup) {
        let pg = null;
        if (def.drawSetup(view([s], r)[0], (w, h) => (pg = layerFor(s, w, h))) && pg) {
          display(s, pg);
          continue;
        }
      }
      const role = def.roles.find((x) => x.id === r[s.uid]) || def.roles[0];
      const pg = s.pg, w = pg.width, h = pg.height;
      const col = p.color(shapeCol[s.uid]);
      pg.push();
      pg.clear();
      pg.background(p.red(col) * 0.25, p.green(col) * 0.25, p.blue(col) * 0.25);
      pg.stroke(p.red(col), p.green(col), p.blue(col), 90);
      pg.strokeWeight(1);
      for (let i = 1; i < 10; i++) {
        pg.line((w * i) / 10, 0, (w * i) / 10, h);
        pg.line(0, (h * i) / 10, w, (h * i) / 10);
      }
      pg.noStroke();
      pg.fill(255);
      pg.textAlign(p.CENTER, p.CENTER);
      pg.textSize(Math.max(14, Math.min(w, h) * 0.09));
      pg.text(s.name, w / 2, h / 2 - Math.min(w, h) * 0.07);
      pg.fill(col);
      pg.textSize(Math.max(12, Math.min(w, h) * 0.07));
      pg.text(role.label, w / 2, h / 2 + Math.min(w, h) * 0.07);
      pg.pop();
      display(s, pg);
    }
  }

  // Stretch a whole buffer over the shape. p5.mapper maps textures in pixels, so we pass
  // the size the texture should cover: the shape's own size (quad/tri) or its bounding box
  // (polygon; curves: bounding box + padding).
  function display(shape, pg) {
    const map = shape.map;
    if (shape.kind === "poly") {
      const b = map.getBounds(map.points);
      map.displayTexture(pg, 0, 0, Math.max(1, b.w), Math.max(1, b.h));
    } else if (shape.kind === "bezier") {
      map.setDimensions();
      map.displayTexture(pg, 0, 0, map.width, map.height);
    } else {
      map.displayTexture(pg, 0, 0, map.width, map.height);
    }
  }

  // ---------- input ----------
  function onKey(key, down) {
    if (mode !== "playing" || !instance) return;
    if (down) held.add(key);
    else held.delete(key);
    if (instance.onKey) instance.onKey(key, down);
  }

  return {
    init, onChange, addShape, removeShape, clear, select, selected,
    setGame, setRole, roles, colors, problem, play, setup, updateAndDraw, onKey,
    get shapes() { return shapes; },
    get mode() { return mode; },
    get gameId() { return gameId; },
    get instance() { return instance; }, // running game (for debugging in the console)
  };
})();
