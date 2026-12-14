// Pulse: an alignment test pattern on every shape (border, grid, pulsing ring, name), to check
// that each warp lines up with its physical object. Space changes the colours.
GameRegistry.register({
  id: "pulse",
  name: "Pulse (test)",
  description: "Test pattern on every shape, to check the alignment.",
  help: "Space: change colours",
  roles: [
    { id: "on", label: "Test pattern", color: "#4fc3f7" },
    { id: "off", label: "Off", color: "#555555" },
  ],

  create(ctx) {
    const shapes = ctx.shapes.filter((s) => s.role === "on");
    let t = 0;
    let hueShift = Math.random() * 360;

    return {
      update(dt) {
        t += dt;
      },

      draw(out) {
        shapes.forEach((shape, i) => {
          const k = SHAPE_KINDS[shape.kind];
          const pg = out.surface(shape, k.width, k.height);
          const w = pg.width, h = pg.height;
          const hue = (hueShift + i * 70) % 360;
          pg.push();
          pg.colorMode(pg.HSB, 360, 100, 100, 1);
          pg.background(hue, 70, 25);
          pg.stroke(hue, 30, 70, 0.5);
          pg.strokeWeight(1);
          for (let j = 1; j < 10; j++) {
            pg.line((w * j) / 10, 0, (w * j) / 10, h);
            pg.line(0, (h * j) / 10, w, (h * j) / 10);
          }
          const r = Math.min(w, h) * (0.25 + 0.15 * Math.sin(t * 3 + i));
          pg.noFill();
          pg.stroke(hue, 80, 100);
          pg.strokeWeight(Math.max(4, Math.min(w, h) * 0.03));
          pg.circle(w / 2, h / 2, r * 2);
          pg.stroke(0, 0, 100);
          pg.strokeWeight(8);
          pg.rect(4, 4, w - 8, h - 8);
          pg.noStroke();
          pg.fill(0, 0, 100);
          pg.textAlign(pg.CENTER, pg.CENTER);
          pg.textSize(Math.max(14, Math.min(w, h) * 0.08));
          pg.text(shape.name, w / 2, h / 2);
          pg.pop();
        });
      },

      onKey(key, down) {
        if (down && key === " ") hueShift = (hueShift + 60) % 360;
      },
    };
  },
});
