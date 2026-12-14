// Media mode: images, videos and live cameras on the shapes (not a game, but it runs like one).
//
// Roles = the media sources added in the control window (src/media.js), plus Off. Shapes with
// the same source form a group:
//   span on  – one picture over the whole group, in projector pixels: as if one big image
//              were projected and each shape shows the part that falls on it
//   span off – every shape shows the whole picture, warped onto the shape
GameRegistry.register({
  id: "media",
  name: "Media (image / video)",
  description: "Show pictures, videos or a camera on the shapes. Shapes with the same source share it.",
  help: "Space: pause / play all videos",
  liveRoles: true, // a shape's source can be changed while it runs
  get roles() {
    return MediaLibrary.roles();
  },

  validate(shapes) {
    if (!MediaLibrary.sources.length) return "Add an image, video or camera in the Media card.";
    if (!shapes.some((s) => s.role !== "off")) return "Give at least one shape a media source.";
    return null;
  },

  create(ctx) {
    MediaLibrary.setPlaying(true);
    const MAX_SURFACE = 1280;

    // Draw a media frame into box {x, y, w, h} of a 2D canvas context, with the source's fit.
    function drawFitted(c, f, box, fit) {
      if (fit === "stretch") {
        c.drawImage(f.el, box.x, box.y, box.w, box.h);
      } else if (fit === "contain") {
        const k = Math.min(box.w / f.w, box.h / f.h);
        const w = f.w * k, h = f.h * k;
        c.drawImage(f.el, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h);
      } else { // cover
        const k = Math.max(box.w / f.w, box.h / f.h);
        const sw = box.w / k, sh = box.h / k;
        c.drawImage(f.el, (f.w - sw) / 2, (f.h - sh) / 2, sw, sh, box.x, box.y, box.w, box.h);
      }
    }

    // Real proportions of a shape (for a buffer warped onto it): edge lengths for a
    // rectangle, the bounding box otherwise.
    function surfaceSize(shape) {
      const o = shape.outline();
      const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
      let w, h;
      if (shape.kind === "quad") {
        w = (d(o[0], o[1]) + d(o[3], o[2])) / 2;
        h = (d(o[0], o[3]) + d(o[1], o[2])) / 2;
      } else {
        const b = Wall.bounds(o);
        w = b.w; h = b.h;
      }
      const k = Math.min(1, MAX_SURFACE / Math.max(w, h, 1));
      return { w: Math.max(16, Math.round(w * k)), h: Math.max(16, Math.round(h * k)) };
    }

    function placeholder(g, text, box) {
      g.push();
      g.noStroke();
      g.fill(25);
      g.rect(box.x, box.y, box.w, box.h);
      g.fill(160);
      g.textAlign(g.CENTER, g.CENTER);
      g.textSize(Math.max(12, Math.min(box.w, box.h) * 0.08));
      g.text(text, box.x + box.w / 2, box.y + box.h / 2);
      g.pop();
    }

    function clipTo(c, outlines) {
      c.beginPath();
      for (const o of outlines) {
        o.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
        c.closePath();
      }
      c.clip();
    }

    return {
      update() {},

      draw(out) {
        const groups = new Map();
        for (const s of ctx.shapes) {
          if (s.role === "off") continue;
          if (!groups.has(s.role)) groups.set(s.role, []);
          groups.get(s.role).push(s);
        }
        let wall = null;
        const spanShapes = [];
        for (const [id, list] of groups) {
          const source = MediaLibrary.get(id);
          if (!source) continue;
          const f = MediaLibrary.frame(source);
          const status = source.error ? `${source.letter}: ${source.error}` : `Loading ${source.letter}…`;
          if (source.span) {
            if (!wall) wall = out.wall(spanShapes);
            spanShapes.push(...list);
            const outlines = list.map((s) => s.outline());
            const box = Wall.bounds(outlines.flat());
            const c = wall.drawingContext;
            c.save();
            clipTo(c, outlines);
            if (f) {
              c.fillStyle = "#000";
              c.fillRect(box.x, box.y, box.w, box.h);
              drawFitted(c, f, box, source.fit);
            } else {
              placeholder(wall, status, box);
            }
            c.restore();
          } else {
            for (const s of list) {
              const { w, h } = surfaceSize(s);
              const g = out.surface(s, w, h);
              g.background(0);
              if (f) drawFitted(g.drawingContext, f, { x: 0, y: 0, w, h }, source.fit);
              else placeholder(g, status, { x: 0, y: 0, w, h });
            }
          }
        }
      },

      onKey(key, down) {
        if (down && key === " ") MediaLibrary.togglePauseAll();
      },

      dispose() {
        MediaLibrary.setPlaying(false);
      },
    };
  },
});
