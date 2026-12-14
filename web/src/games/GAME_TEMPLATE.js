// Template for a new game. This file is NOT loaded.
// 1. Copy it to src/games/<your-game>.js and change id/name/roles.
// 2. Add <script src="src/games/<your-game>.js"></script> to index.html (before gameManager.js).
// 3. Pick it in the control window's Game list and give each shape a role.
// The full interface is described in src/gameRegistry.js; see snake.js (whole wall) and
// breakout.js (per-shape buffers + geometry) for complete examples.
GameRegistry.register({
  id: "my-game",
  name: "My Game",
  description: "One line shown in the control window.",
  help: "Space: something",
  roles: [
    { id: "play", label: "Play area", color: "#4fc3f7" }, // first = default
    { id: "off", label: "Off", color: "#555555" },
  ],

  // Optional: return a message if the roles don't make sense; Start stays disabled.
  validate(shapes) {
    return shapes.some((s) => s.role === "play") ? null : "Give at least one shape the role Play area.";
  },

  create(ctx) {
    // ctx.shapes: [{ uid, name, kind, role, outline() }]  outline() = canvas-pixel polygon
    // ctx.isDown("ArrowLeft"), ctx.mouse() -> { x, y, moved }, ctx.calibration
    const areas = ctx.shapes.filter((s) => s.role === "play");
    let t = 0;

    return {
      update(dt) {
        t += dt;
      },

      draw(out) {
        // Option A: one buffer per shape, warped onto it (origin top-left of the buffer)
        for (const s of areas) {
          const pg = out.surface(s, 400, 400);
          pg.background(20);
          pg.fill(255);
          pg.circle(200 + 150 * Math.sin(t), 200, 40);
        }
        // Option B: draw in projector pixels across the wall, visible only inside `areas`
        // const g = out.wall(areas);
        // g.fill(255); g.circle(mouseX, mouseY, 40);
      },

      onKey(key, down) {
        // key names like KeyboardEvent.key: "ArrowLeft", " ", "a" ...
      },

      dispose() {},
    };
  },
});
