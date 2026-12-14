// Snake across the whole wall.
//
// One grid covers the projection (CONFIG.snake.cell pixels); cells inside "Floor" shapes are
// playable. The snake glides smoothly from cell to cell. When the cell ahead is not floor it
// keeps going in a straight line, unseen, until it reaches floor again: across the gap to the
// next shape, or around the edge of the wall to the far side. Touching shapes (snap them
// together) connect directly. It dies only by biting itself.
GameRegistry.register({
  id: "snake",
  name: "Snake",
  description: "One snake moving across all Floor shapes, crossing the gaps between them.",
  help: "Arrows: steer · Space: start / pause / restart",
  roles: [
    { id: "floor", label: "Floor", color: "#2ecc71" },
    { id: "off", label: "Off", color: "#555555" },
  ],

  validate(shapes) {
    return shapes.some((s) => s.role === "floor") ? null : "Give at least one shape the role Floor.";
  },

  create(ctx) {
    const cfg = CONFIG.snake;
    const DIRS = {
      ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
      ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
    };
    const floors = ctx.shapes.filter((s) => s.role === "floor");
    let grid = null;        // { w, h, cols, rows, floor: Uint8Array, cells: [index], home }
    let snake, prev, dir, queue, acc, speed, state, score, food, deathFlash;
    let best = 0;
    let t = 0;

    // ---------- grid ----------
    function buildGrid() {
      const cell = cfg.cell;
      const cols = Math.floor(width / cell), rows = Math.floor(height / cell);
      const outlines = floors.map((s) => s.outline());
      const floor = new Uint8Array(cols * rows);
      const cells = [];
      const inner = []; // cells completely inside a shape (food goes here, not half cut off)
      const k = cell * 0.4;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = (c + 0.5) * cell, y = (r + 0.5) * cell;
          if (outlines.some((o) => Wall.contains(o, x, y))) {
            floor[r * cols + c] = 1;
            cells.push(r * cols + c);
            const corners = [[-k, -k], [k, -k], [k, k], [-k, k]];
            if (corners.every(([dx, dy]) => outlines.some((o) => Wall.contains(o, x + dx, y + dy)))) inner.push(r * cols + c);
          }
        }
      }
      // "home": the middle of the biggest floor shape (start point, score display)
      const big = outlines.slice().sort((a, b) => Wall.area(b) - Wall.area(a))[0];
      const b = Wall.bounds(big);
      grid = { w: width, h: height, cols, rows, floor, cells, inner, home: { x: b.x + b.w / 2, y: b.y + b.h / 2 } };
    }

    const isFloor = (c, r) => grid.floor[r * grid.cols + c] === 1;
    const same = (a, b) => a.c === b.c && a.r === b.r;

    // Next floor cell going in direction d, crossing gaps and wrapping at the wall's edge.
    function ahead(cell, d) {
      let c = cell.c, r = cell.r;
      const n = d.x ? grid.cols : grid.rows;
      for (let i = 0; i < n; i++) {
        c = (c + d.x + grid.cols) % grid.cols;
        r = (r + d.y + grid.rows) % grid.rows;
        if (isFloor(c, r)) return { c, r };
      }
      return { c: cell.c, r: cell.r };
    }

    function reset() {
      if (!grid || grid.w !== width || grid.h !== height) buildGrid();
      // start on the floor cell closest to home, facing the longest straight run of floor
      let start = null, bestD = Infinity;
      for (const i of grid.cells) {
        const c = i % grid.cols, r = Math.floor(i / grid.cols);
        const d = Math.hypot((c + 0.5) * cfg.cell - grid.home.x, (r + 0.5) * cfg.cell - grid.home.y);
        if (d < bestD) { bestD = d; start = { c, r }; }
      }
      dir = Object.values(DIRS)
        .map((d) => {
          let n = 0, c = start.c, r = start.r;
          while (n < 50) {
            c += d.x; r += d.y;
            if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows || !isFloor(c, r)) break;
            n++;
          }
          return { d, n };
        })
        .sort((a, b) => b.n - a.n)[0].d;
      // all segments start on the same cell and unfold as the snake moves
      snake = Array.from({ length: cfg.startLength }, () => ({ ...start }));
      prev = snake.map((s) => ({ ...s }));
      queue = [];
      acc = 0;
      speed = cfg.startSpeed;
      score = 0;
      state = "ready";
      deathFlash = 0;
      placeFood();
    }

    function placeFood() {
      const taken = (i) => snake.some((s) => s.r * grid.cols + s.c === i);
      let free = grid.inner.filter((i) => !taken(i));
      if (!free.length) free = grid.cells.filter((i) => !taken(i));
      if (!free.length) { food = null; return; }
      const i = free[Math.floor(Math.random() * free.length)];
      food = { c: i % grid.cols, r: Math.floor(i / grid.cols) };
    }

    function step() {
      if (queue.length) dir = queue.shift();
      const head = ahead(snake[0], dir);
      const eating = food && same(head, food);
      const body = eating ? snake : snake.slice(0, -1); // the tail moves away unless growing
      if (body.some((s) => same(s, head))) {
        state = "dead";
        deathFlash = 1;
        best = Math.max(best, score);
        return;
      }
      prev = snake.map((s) => ({ ...s }));
      snake = [head, ...snake];
      if (eating) {
        score++;
        speed = Math.min(cfg.maxSpeed, speed + cfg.speedStep);
        placeFood();
      } else {
        snake.pop();
      }
    }

    // ---------- drawing ----------
    const centre = (cell) => ({ x: (cell.c + 0.5) * cfg.cell, y: (cell.r + 0.5) * cfg.cell });

    // Interpolated position of segment i (glides unless it just jumped across a gap).
    function segPos(i, f) {
      const cur = centre(snake[i]);
      const p0 = prev[i] ? prev[i] : snake[i];
      if (Math.abs(p0.c - snake[i].c) + Math.abs(p0.r - snake[i].r) !== 1) return { ...cur, jump: true };
      const a = centre(p0);
      return { x: a.x + (cur.x - a.x) * f, y: a.y + (cur.y - a.y) * f, jump: false };
    }

    function draw(out) {
      const g = out.wall(floors);
      const cell = cfg.cell;
      const f = state === "playing" ? Math.min(1, acc * speed) : 1;

      // floor: dark green with a faint grid
      g.push();
      g.background(8, 30, 18);
      g.stroke(30, 80, 50, 70);
      g.strokeWeight(1);
      for (let x = 0; x <= grid.w; x += cell) g.line(x, 0, x, grid.h);
      for (let y = 0; y <= grid.h; y += cell) g.line(0, y, grid.w, y);

      // score as a big watermark in the middle of the biggest shape
      g.noStroke();
      g.fill(255, 255, 255, 28);
      g.textAlign(g.CENTER, g.CENTER);
      g.textSize(cell * 4);
      g.text(score, grid.home.x, grid.home.y);

      // food
      if (food) {
        const fc = centre(food);
        const pulse = 1 + 0.15 * Math.sin(t * 8);
        g.fill(255, 70, 70, 60);
        g.circle(fc.x, fc.y, cell * 1.3 * pulse);
        g.fill(255, 80, 80);
        g.circle(fc.x, fc.y, cell * 0.7 * pulse);
      }

      // body: thick rounded lines between neighbouring segments, then circles
      const pts = snake.map((_, i) => segPos(i, f));
      const n = pts.length;
      g.strokeCap(g.ROUND);
      for (let i = n - 1; i > 0; i--) {
        const a = pts[i], b = pts[i - 1];
        if (Math.hypot(a.x - b.x, a.y - b.y) > cell * 1.5) continue; // across a gap: no line
        const k = i / n;
        g.stroke(40 + 80 * (1 - k), 200 - 60 * k, 90);
        g.strokeWeight(cell * 0.72);
        g.line(a.x, a.y, b.x, b.y);
      }
      g.noStroke();
      const head = pts[0];
      const dead = state === "dead";
      g.fill(dead ? g.color(255, 90, 90) : g.color(140, 255, 160));
      g.circle(head.x, head.y, cell * 0.9);
      // eyes
      g.fill(10);
      const ex = -dir.y, ey = dir.x; // perpendicular to the direction
      for (const s of [-1, 1]) {
        g.circle(head.x + dir.x * cell * 0.15 + ex * s * cell * 0.2, head.y + dir.y * cell * 0.15 + ey * s * cell * 0.2, cell * 0.16);
      }

      // messages
      const msg = state === "ready" ? "Press an arrow or Space to start"
        : state === "paused" ? "Paused – Space to continue"
        : state === "dead" ? `Game over – score ${score} (best ${best}) – Space to restart` : "";
      if (msg) {
        g.fill(255);
        g.textSize(Math.max(16, cell * 0.7));
        g.text(msg, grid.home.x, grid.home.y + cell * 2.6);
      }
      if (deathFlash > 0) {
        g.background(255, 60, 60, 120 * deathFlash);
      }
      g.pop();
    }

    reset();

    return {
      update(dt) {
        t += dt;
        if (grid.w !== width || grid.h !== height) reset(); // projector window resized
        deathFlash = Math.max(0, deathFlash - dt * 2);
        if (state !== "playing") return;
        acc += dt;
        const stepTime = 1 / speed;
        while (acc >= stepTime && state === "playing") {
          acc -= stepTime;
          step();
        }
      },

      draw,

      // for the browser console / tests
      debug: () => ({ snake, dir, state, score, food, grid }),

      onKey(key, down) {
        if (!down) return;
        const d = DIRS[key];
        if (d) {
          const last = queue.length ? queue[queue.length - 1] : dir;
          if (d.x === -last.x && d.y === -last.y && snake.length > 1 && state === "playing") return; // no U-turn
          if (state === "ready") { dir = d; state = "playing"; return; }
          if (state === "playing" && (d.x !== last.x || d.y !== last.y) && queue.length < 2) queue.push(d);
        } else if (key === " ") {
          if (state === "ready") state = "playing";
          else if (state === "playing") state = "paused";
          else if (state === "paused") state = "playing";
          else if (state === "dead") reset();
        }
      },
    };
  },
});
