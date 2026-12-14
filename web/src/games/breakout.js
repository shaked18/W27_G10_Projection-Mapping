// Breakout with real objects as obstacles.
//
// Roles: one Rectangle is the "Main screen" (the playfield: bricks, paddle, ball, drawn flat
// and warped onto it). Every "Obstacle" shape is a physical object: its outline is converted
// into the playfield's flat coordinates (the main screen's perspective is undone), the ball
// bounces off it, bricks under it are left out, and the object itself is lit in a glowing
// colour that flashes when hit; each obstacle has its own colour.
const BREAKOUT_OBSTACLE_COLOURS = ["#b061ff", "#ff4fd8", "#ffd23c", "#3cffe0", "#ff7a3c", "#7cff4f", "#ff3c6e", "#4f7bff"];

GameRegistry.register({
  id: "breakout",
  name: "Breakout",
  description: "Main screen = the playfield; Obstacle shapes are real objects the ball bounces off.",
  help: "←/→ or mouse on the projector: paddle · Space: launch / restart",
  roles: [
    { id: "main", label: "Main screen", color: "#4fc3f7" },
    { id: "obstacle", label: "Obstacle", color: "#b061ff" },
    { id: "off", label: "Off", color: "#555555" },
  ],

  // Shapes without a chosen role: the biggest rectangle becomes the main screen (if none was
  // chosen), everything else an obstacle.
  autoRoles(unset, all) {
    const out = {};
    let main = all.find((s) => s.role === "main");
    if (!main) {
      main = unset.filter((s) => s.kind === "quad").sort((a, b) => Wall.area(b.outline()) - Wall.area(a.outline()))[0];
      if (main) out[main.uid] = "main";
    }
    for (const s of unset) if (!out[s.uid]) out[s.uid] = "obstacle";
    return out;
  },

  // every obstacle its own colour (in the order they were added; same in setup and play)
  shapeColors(shapes) {
    const out = {};
    shapes.filter((s) => s.role === "obstacle").forEach((s, i) => (out[s.uid] = BREAKOUT_OBSTACLE_COLOURS[i % BREAKOUT_OBSTACLE_COLOURS.length]));
    return out;
  },

  validate(shapes) {
    const mains = shapes.filter((s) => s.role === "main");
    if (!mains.length) return "Choose a Rectangle as the Main screen.";
    if (mains.length > 1) return "Only one shape can be the Main screen.";
    if (mains[0].kind !== "quad") return "The Main screen must be a Rectangle.";
    return null;
  },

  create(ctx) {
    const cfg = CONFIG.breakout;
    const W = cfg.width, H = cfg.height;
    const main = ctx.shapes.find((s) => s.role === "main");
    const obstacleShapes = ctx.shapes.filter((s) => s.role === "obstacle");
    const BRICK_COLOURS = ["#ff3c3c", "#ff9f3c", "#a0ff3c", "#3cffc8", "#3cb4ff"];
    const BORDER = 10, HUD = 64;
    const paddle = { w: 190, h: 18, y: H - 54, x: W / 2 };
    const R = 11;

    let frame = null, frameSize = "";   // main screen perspective (refreshed on resize)
    let obstacles = [];                 // [{ shape, poly (playfield px), rgb, flash }]
    let bricks = [];
    let ball, state, lives, score, level, baseSpeed, message, messageTimer;
    let best = 0;

    // ---------- geometry ----------
    const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

    function refreshGeometry() {
      const size = `${width}x${height}`;
      if (size === frameSize) return;
      frameSize = size;
      frame = Wall.quadFrame(main);
      obstacles = obstacleShapes.map((shape, i) => ({
        shape,
        rgb: hexRgb(BREAKOUT_OBSTACLE_COLOURS[i % BREAKOUT_OBSTACLE_COLOURS.length]),
        poly: shape.outline().map((p) => {
          const u = frame.toUnit(p.x, p.y);
          return { x: u.x * W, y: u.y * H };
        }),
        flash: 0,
      }));
    }

    function buildBricks() {
      bricks = [];
      const rows = 5, cols = 10, gap = 6, side = 40, top = HUD + 20, bh = 28;
      const bw = (W - 2 * side - (cols - 1) * gap) / cols;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const b = { x: side + c * (bw + gap), y: top + r * (bh + gap), w: bw, h: bh, colour: BRICK_COLOURS[r] };
          if (!obstacles.some((o) => overlaps(b, o.poly))) bricks.push(b);
        }
      }
    }

    // Rough rectangle/polygon overlap: sample points of the brick, or polygon points in it.
    function overlaps(b, poly) {
      for (let i = 0; i <= 2; i++) {
        for (let j = 0; j <= 2; j++) {
          if (Wall.contains(poly, b.x + (b.w * i) / 2, b.y + (b.h * j) / 2)) return true;
        }
      }
      return poly.some((p) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h);
    }

    // ---------- game flow ----------
    function newGame() {
      refreshGeometry();
      lives = cfg.lives;
      score = 0;
      level = 1;
      baseSpeed = cfg.ballSpeed;
      buildBricks();
      readyBall();
    }

    function readyBall() {
      ball = { x: paddle.x, y: paddle.y - R - 2, vx: 0, vy: 0, speed: baseSpeed };
      state = "ready";
    }

    function launch() {
      const a = ((Math.random() * 60 - 30) * Math.PI) / 180;
      ball.vx = ball.speed * Math.sin(a);
      ball.vy = -ball.speed * Math.cos(a);
      state = "playing";
    }

    function say(text, seconds = 1.5) {
      message = text;
      messageTimer = seconds;
    }

    // ---------- physics ----------
    function setSpeed(s) {
      const k = s / Math.hypot(ball.vx, ball.vy);
      ball.vx *= k;
      ball.vy *= k;
      ball.speed = s;
    }

    function physics(dt) {
      const dist = ball.speed * dt;
      const steps = Math.max(1, Math.ceil(dist / (R * 0.5)));
      const h = dt / steps;
      for (let i = 0; i < steps && state === "playing"; i++) {
        ball.x += ball.vx * h;
        ball.y += ball.vy * h;
        walls();
        paddleHit();
        for (const o of obstacles) if (polygonHit(o)) break;
        brickHit();
        keepAngle();
      }
    }

    function walls() {
      if (ball.x < BORDER + R) { ball.x = BORDER + R; ball.vx = Math.abs(ball.vx); }
      if (ball.x > W - BORDER - R) { ball.x = W - BORDER - R; ball.vx = -Math.abs(ball.vx); }
      if (ball.y < BORDER + R) { ball.y = BORDER + R; ball.vy = Math.abs(ball.vy); }
      if (ball.y > H + R * 2) lose();
    }

    function lose() {
      lives--;
      if (lives <= 0) {
        best = Math.max(best, score);
        state = "over";
      } else {
        say(`${lives} ${lives === 1 ? "life" : "lives"} left`);
        readyBall();
      }
    }

    function paddleHit() {
      const left = paddle.x - paddle.w / 2;
      if (ball.vy > 0 && ball.y + R >= paddle.y && ball.y - R <= paddle.y + paddle.h &&
          ball.x >= left - R && ball.x <= left + paddle.w + R) {
        ball.y = paddle.y - R;
        const rel = Math.max(-1, Math.min(1, (ball.x - paddle.x) / (paddle.w / 2)));
        const a = (rel * 60 * Math.PI) / 180;
        ball.vx = ball.speed * Math.sin(a);
        ball.vy = -ball.speed * Math.cos(a);
      }
    }

    // Circle against a polygon: push the ball out along the normal of the closest edge
    // and reflect its velocity.
    function polygonHit(o) {
      const poly = o.poly;
      let best = null;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const q = closestOnSegment(poly[j], poly[i], ball.x, ball.y);
        const d = Math.hypot(ball.x - q.x, ball.y - q.y);
        if (!best || d < best.d) best = { q, d };
      }
      const inside = Wall.contains(poly, ball.x, ball.y);
      if (!best || (!inside && best.d >= R)) return false;
      let nx = (ball.x - best.q.x) / (best.d || 1), ny = (ball.y - best.q.y) / (best.d || 1);
      if (inside) { nx = -nx; ny = -ny; }
      ball.x = best.q.x + nx * (R + 0.5);
      ball.y = best.q.y + ny * (R + 0.5);
      const dot = ball.vx * nx + ball.vy * ny;
      if (dot < 0) {
        ball.vx -= 2 * dot * nx;
        ball.vy -= 2 * dot * ny;
      }
      o.flash = 1;
      o.hits = (o.hits || 0) + 1;
      return true;
    }

    function closestOnSegment(a, b, x, y) {
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len));
      return { x: a.x + t * dx, y: a.y + t * dy };
    }

    function brickHit() {
      for (let i = 0; i < bricks.length; i++) {
        const b = bricks[i];
        const cx = Math.max(b.x, Math.min(ball.x, b.x + b.w));
        const cy = Math.max(b.y, Math.min(ball.y, b.y + b.h));
        if (Math.hypot(ball.x - cx, ball.y - cy) >= R) continue;
        // bounce on the side with the smaller overlap
        const ox = Math.min(ball.x + R - b.x, b.x + b.w - (ball.x - R));
        const oy = Math.min(ball.y + R - b.y, b.y + b.h - (ball.y - R));
        if (ox < oy) ball.vx = ball.x < b.x + b.w / 2 ? -Math.abs(ball.vx) : Math.abs(ball.vx);
        else ball.vy = ball.y < b.y + b.h / 2 ? -Math.abs(ball.vy) : Math.abs(ball.vy);
        bricks.splice(i, 1);
        score += 10 * level;
        setSpeed(Math.min(cfg.ballSpeedMax, ball.speed + cfg.ballSpeedStep));
        if (!bricks.length) {
          level++;
          baseSpeed = Math.min(cfg.ballSpeedMax, baseSpeed + 60);
          buildBricks();
          say(`Level ${level}`);
          readyBall();
        }
        return;
      }
    }

    // never let the ball travel almost horizontally
    function keepAngle() {
      const min = ball.speed * 0.28;
      if (Math.abs(ball.vy) < min) {
        ball.vy = Math.sign(ball.vy || -1) * min;
        ball.vx = Math.sign(ball.vx || 1) * Math.sqrt(Math.max(0, ball.speed ** 2 - min ** 2));
      }
    }

    // ---------- input ----------
    function movePaddle(dt) {
      let dx = 0;
      if (ctx.isDown("ArrowLeft")) dx -= cfg.paddleSpeed * dt;
      if (ctx.isDown("ArrowRight")) dx += cfg.paddleSpeed * dt;
      paddle.x += dx;
      const m = ctx.mouse();
      if (m.moved) {
        const u = frame.toUnit(m.x, m.y);
        if (u.x > -0.2 && u.x < 1.2 && u.y > -0.2 && u.y < 1.2) paddle.x = u.x * W;
      }
      paddle.x = Math.max(BORDER + paddle.w / 2, Math.min(W - BORDER - paddle.w / 2, paddle.x));
      if (state === "ready") ball.x = paddle.x;
    }

    // ---------- drawing ----------
    function drawMain(g) {
      g.push();
      g.background(0);
      g.noFill();
      g.stroke(255);
      g.strokeWeight(BORDER);
      g.rect(BORDER / 2, BORDER / 2, W - BORDER, H - BORDER);

      g.noStroke();
      for (const b of bricks) {
        g.fill(b.colour);
        g.rect(b.x, b.y, b.w, b.h, 4);
      }
      g.fill(230);
      g.rect(paddle.x - paddle.w / 2, paddle.y, paddle.w, paddle.h, 8);
      g.fill(255, 220, 60);
      g.circle(ball.x, ball.y, R * 2);

      // HUD
      g.fill(255);
      g.textSize(30);
      g.textAlign(g.LEFT, g.CENTER);
      g.text(`Score ${score}`, BORDER + 24, HUD / 2 + 4);
      g.textAlign(g.CENTER, g.CENTER);
      g.text(`Level ${level}`, W / 2, HUD / 2 + 4);
      g.textAlign(g.RIGHT, g.CENTER);
      g.text(`${"● ".repeat(Math.max(0, lives)).trim()}   Best ${best}`, W - BORDER - 24, HUD / 2 + 4);

      const text = state === "over" ? `Game over – score ${score} – Space to restart`
        : messageTimer > 0 ? message
        : state === "ready" ? "Space to launch" : "";
      if (text) {
        g.textAlign(g.CENTER, g.CENTER);
        g.textSize(44);
        g.fill(255);
        g.text(text, W / 2, H * 0.62);
      }
      g.pop();
    }

    function drawObstacle(g, o) {
      const k = 0.55 + 0.45 * o.flash;
      g.background(o.rgb[0] * k, o.rgb[1] * k, o.rgb[2] * k);
    }

    newGame();

    return {
      update(dt) {
        refreshGeometry();
        messageTimer = Math.max(0, (messageTimer || 0) - dt);
        for (const o of obstacles) o.flash = Math.max(0, o.flash - dt * 3);
        movePaddle(dt);
        if (state === "playing") physics(dt);
      },

      draw(out) {
        drawMain(out.surface(main, W, H));
        for (const o of obstacles) drawObstacle(out.surface(o.shape, 64, 64), o);
      },

      // for the browser console / tests
      debug: () => ({ ball, paddle, obstacles, bricks: bricks.length, state, score, lives }),

      onKey(key, down) {
        if (!down || key !== " ") return;
        if (state === "ready") launch();
        else if (state === "over") newGame();
      },
    };
  },
});
