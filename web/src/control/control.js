// Control window (control.html, on the laptop screen). It holds no state of its own: the
// projector page owns shapes, games and calibration, sends its state here, and this window
// sends commands back (see src/remote.js for the list).
(() => {
  const ICONS = {
    quad:   '<rect x="5" y="9" width="30" height="22" rx="1"/>',
    tri:    '<polygon points="20,6 35,33 5,33"/>',
    poly:   '<polygon points="20,5 34,13 34,28 20,36 6,28 6,13"/>',
    bezier: '<path d="M6 24 C6 8 22 4 30 10 C38 16 36 32 22 34 C12 35 6 32 6 24 Z"/>',
  };
  const icon = (kind) => `<svg viewBox="0 0 40 40" aria-hidden="true">${ICONS[kind] || ""}</svg>`;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const $ = (id) => document.getElementById(id);

  let state = null;
  let lastStateAt = 0;
  let paletteKinds = "";
  let shapesHtml = "";
  let gamesKey = "";
  // keys passed to the game while playing (KeyboardEvent.key names)
  const GAME_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "]);

  // ---------- messages from the projector ----------
  Bus.on("state", (s) => {
    state = s;
    lastStateAt = performance.now();
    render();
  });
  Bus.on("preview", ({ img }) => {
    $("preview").src = img;
  });
  Bus.on("layout", (json) => {
    const blob = new Blob([JSON.stringify(json, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "layout.json";
    a.click();
    URL.revokeObjectURL(a.href);
  });
  Bus.on("error", ({ message }) => alert(message));

  // ---------- rendering ----------
  function render() {
    const connected = state && performance.now() - lastStateAt < 3000;
    $("app").classList.toggle("disconnected", !connected);
    $("conn").textContent = connected ? "Projector: connected" : "Projector: not connected";
    $("conn").classList.toggle("ok", !!connected);
    if (!state) return;

    document.body.dataset.mode = state.mode;

    // palette (only rebuilt if the list of kinds changes)
    const kinds = JSON.stringify(state.kinds);
    if (kinds !== paletteKinds) {
      paletteKinds = kinds;
      $("palette").innerHTML = Object.entries(state.kinds).map(([kind, label]) => `
        <button class="shape" data-add="${kind}" title="Add ${esc(label).toLowerCase()}">
          ${icon(kind)}<span>${esc(label)}</span>
        </button>`).join("");
    }

    // game
    const game = state.games.find((g) => g.id === state.game) || state.games[0];
    const key = JSON.stringify(state.games.map((g) => g.id));
    if (key !== gamesKey) {
      gamesKey = key;
      $("game").innerHTML = state.games.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join("");
    }
    if (document.activeElement !== $("game")) $("game").value = state.game;
    $("game-name").textContent = game.name;
    $("game-desc").textContent = game.description;
    $("game-help").textContent = game.help ? `Keys: ${game.help}` : "";
    $("problem").textContent = state.problem || "";
    $("problem").hidden = !state.problem;

    // shapes with their role in the game (rebuilt only when changed, so an open dropdown
    // isn't closed every second)
    const roleOf = (id) => game.roles.find((r) => r.id === id) || game.roles[0];
    const html = state.shapes.length
      ? state.shapes.map((s) => `
          <li data-uid="${s.uid}" class="${s.selected ? "selected" : ""}">
            ${icon(s.kind)}
            <span class="name">${esc(s.name)}</span>
            <span class="dot" style="background:${s.color || roleOf(s.role).color || "#888"}"></span>
            <select title="Role of this shape in ${esc(game.name)}" ${state.mode === "playing" && !game.liveRoles ? "disabled" : ""}>
              ${game.roles.map((r) => `<option value="${r.id}" ${r.id === s.role ? "selected" : ""}>${esc(r.label)}</option>`).join("")}
            </select>
            <button class="ghost remove setup-only" data-remove="${s.uid}" title="Remove">✕</button>
          </li>`).join("")
      : `<li class="empty">No shapes yet – add one above.</li>`;
    if (html !== shapesHtml && !document.activeElement.matches("#shapes select")) {
      shapesHtml = html;
      $("shapes").innerHTML = html;
    }

    renderMedia(game);
    renderDraw(game);

    $("outlines").checked = state.outlines;
    $("snap").checked = state.snap;

    // camera calibration
    const c = state.calibration;
    const searching = c.state === "searching" || c.state === "starting";
    let status, hint = "";
    if (c.state === "starting") status = "Starting camera…";
    else if (c.state === "searching") {
      status = `Looking for markers: ${c.found}/${c.total}`;
      hint = "Aim the USB camera at the projection until all 4 markers are outlined in green.";
    } else if (c.state === "error") status = c.message;
    else status = c.calibratedAt ? `Calibrated ${new Date(c.calibratedAt).toLocaleString()}` : "Not calibrated";
    $("cam-status").textContent = status;
    $("cam-status").className = `status ${c.state === "error" ? "bad" : c.calibratedAt && !searching ? "ok" : ""}`;
    $("cam-hint").textContent = hint;
    $("preview").hidden = !searching || !$("preview").src;
    $("skip").hidden = !(searching || c.state === "error");

    // start / stop
    const playing = state.mode === "playing";
    $("start").textContent = playing ? "■ Stop game" : "▶ Start game";
    $("start").dataset.act = playing ? "stop" : "start";
    $("start").classList.toggle("stop", playing);
    $("start").disabled = !playing && (!!state.problem || searching || c.state === "error");
  }

  // ---------- draw (Draw mode + smart pen) ----------
  let swatchKey = "";

  function renderDraw(game) {
    const show = game.id === "draw";
    $("draw-card").hidden = !show;
    if (!show) return;
    const d = state.draw, pen = state.pen;
    const key = JSON.stringify([d.colours, d.sizes]);
    if (key !== swatchKey) {
      swatchKey = key;
      $("swatches").innerHTML = d.colours.map((c) =>
        `<button class="swatch" data-color="${c}" style="--c:${c}" title="${c}"></button>`).join("");
      $("sizes").innerHTML = d.sizes.map((s) =>
        `<button class="size" data-size="${s}" title="${s} px"><span style="width:${Math.max(4, s / 1.4)}px;height:${Math.max(4, s / 1.4)}px"></span></button>`).join("");
    }
    document.querySelectorAll("#swatches .swatch").forEach((b) => b.classList.toggle("on", !d.eraser && b.dataset.color === d.color));
    document.querySelectorAll("#sizes .size").forEach((b) => {
      b.classList.toggle("on", +b.dataset.size === d.size);
      b.querySelector("span").style.background = d.eraser ? "#ccc" : d.color;
    });
    $("eraser").classList.toggle("on", d.eraser);
    if (document.activeElement !== $("board")) $("board").value = d.board;

    const line = (ok, text, warn) => `<li class="${ok ? "ok" : warn ? "warn" : "bad"}">${ok ? "✓" : "✗"} ${esc(text)}</li>`;
    $("pen-status").innerHTML = [
      pen.error ? line(false, `Camera: ${pen.error}`) : line(pen.active, pen.active ? "USB camera on" : "USB camera starting…", true),
      line(pen.calibrated, pen.calibrated ? "Camera calibrated (projected barcodes)" : "Run camera calibration first, so the pen can be placed on the wall"),
      line(pen.markerSeen, pen.markerSeen ? "Pen marker seen" : "Pen marker not seen (marker id 5 must face the camera)", true),
      line(pen.connected, pen.connected ? `Pen connected – ${pen.down ? "touching" : "lifted"}` : "No signal from the pen (ESP32 on the same Wi-Fi? UDP port 5005)", true),
    ].join("") + `<li class="muted">Camera model: ${esc(pen.cameraModel)}</li>`;
    $("pen-preview").hidden = !$("pen-view").checked || !$("pen-preview").src;
  }

  Bus.on("penPreview", ({ img }) => {
    $("pen-preview").src = img;
    $("pen-preview").hidden = !$("pen-view").checked;
  });
  Bus.on("drawing", ({ img }) => {
    const a = document.createElement("a");
    a.href = img;
    a.download = `drawing-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.png`;
    a.click();
  });
  $("pen-view").addEventListener("change", (e) => {
    Bus.send("penPreview", { on: e.target.checked });
    if (!e.target.checked) $("pen-preview").hidden = true;
  });
  $("draw-card").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || !state) return;
    if (b.dataset.color) Bus.send("drawTool", { color: b.dataset.color });
    else if (b.dataset.size) Bus.send("drawTool", { size: +b.dataset.size });
    else if (b.dataset.draw === "eraser") Bus.send("drawTool", { eraser: !state.draw.eraser });
    else if (b.dataset.draw === "undo") Bus.send("drawUndo");
    else if (b.dataset.draw === "clear") Bus.send("drawClear");
    else if (b.dataset.draw === "save") Bus.send("saveDrawing");
  });
  $("board").addEventListener("change", (e) => {
    Bus.send("drawTool", { board: e.target.value });
    e.target.blur();
  });

  // ---------- media (Media mode) ----------
  let sourcesHtml = "";
  let camerasKey = "";
  const TYPE_ICON = { image: "🖼", video: "🎬", camera: "📷" };

  function renderMedia(game) {
    $("media-card").hidden = game.id !== "media";
    const m = state.media;
    const camKey = JSON.stringify(m.cameras);
    if (camKey !== camerasKey) {
      camerasKey = camKey;
      $("camera-select").innerHTML = m.cameras.length
        ? m.cameras.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("")
        : `<option value="">No camera found</option>`;
    }
    const html = m.sources.length
      ? m.sources.map((s) => `
        <li data-id="${s.id}">
          <div class="src-head">
            <span class="dot" style="background:${s.color}"></span>
            <b>${s.letter}</b>
            <span class="name" title="${esc(s.name)}">${TYPE_ICON[s.type] || ""} ${esc(s.name)}</span>
            ${s.error ? `<span class="bad">${esc(s.error)}</span>` : s.ready ? "" : `<span class="muted">loading…</span>`}
            <button class="ghost" data-mremove title="Remove">✕</button>
          </div>
          <div class="src-opts">
            <select data-opt="span" title="Several shapes with this source">
              <option value="1" ${s.span ? "selected" : ""}>Span over shapes</option>
              <option value="0" ${s.span ? "" : "selected"}>Copy on each</option>
            </select>
            <select data-opt="fit" title="How the picture fills the shape">
              <option value="cover" ${s.fit === "cover" ? "selected" : ""}>Fill</option>
              <option value="contain" ${s.fit === "contain" ? "selected" : ""}>Fit inside</option>
              <option value="stretch" ${s.fit === "stretch" ? "selected" : ""}>Stretch</option>
            </select>
          </div>
          ${s.type === "video" ? `
          <div class="src-video">
            <button class="ghost" data-mact="paused" title="${s.paused ? "Play" : "Pause"}">${s.paused ? "▶" : "⏸"}</button>
            <button class="ghost" data-mact="restart" title="From the start">⏮</button>
            <button class="ghost ${s.loop ? "on" : ""}" data-mact="loop" title="Loop">🔁</button>
            <button class="ghost" data-mact="muted" title="${s.muted ? "Unmute" : "Mute"}">${s.muted || s.volume === 0 ? "🔇" : "🔊"}</button>
            <input type="range" min="0" max="1" step="0.05" value="${s.volume}" data-opt="volume" title="Volume" ${s.muted ? 'class="muted-range"' : ""} />
          </div>` : ""}
        </li>`).join("")
      : `<li class="empty">No media yet – add a file, search, a link or a camera.</li>`;
    if (html !== sourcesHtml && !$("sources").contains(document.activeElement)) {
      sourcesHtml = html;
      $("sources").innerHTML = html;
    }
  }

  function busy(text) {
    $("media-busy").textContent = text || "";
    $("media-busy").hidden = !text;
  }

  async function api(url, options) {
    let r;
    try {
      r = await fetch(url, options);
    } catch {
      throw new Error("the app server is not reachable (start it with python web/launch.py)");
    }
    const json = await r.json().catch(() => ({ error: `server answered ${r.status} (start it with python web/launch.py)` }));
    if (!r.ok || json.error) throw new Error(json.error || `error ${r.status}`);
    return json;
  }

  async function addFromLink(url, name) {
    busy(`Downloading ${name || url}…`);
    try {
      const f = await api("/api/fetch", { method: "POST", body: JSON.stringify({ url }) });
      Bus.send("addMedia", { type: f.type, src: f.path, name: name || f.name });
      busy("");
      return true;
    } catch (err) {
      busy(`Could not add it: ${err.message}`);
      return false;
    }
  }

  document.querySelector("#media-card .tabs").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-panel]");
    if (!b) return;
    if (b.dataset.panel === "file") return $("media-file").click();
    for (const name of ["search", "link", "camera"]) {
      const panel = $(`panel-${name}`);
      panel.hidden = name !== b.dataset.panel || !panel.hidden;
    }
    if (b.dataset.panel === "camera") Bus.send("refreshCameras");
    const focus = { search: "search-q", link: "link-url" }[b.dataset.panel];
    if (focus && !$(`panel-${b.dataset.panel}`).hidden) $(focus).focus();
  });

  $("media-file").addEventListener("change", async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    for (const file of files) {
      busy(`Uploading ${file.name}…`);
      try {
        const f = await api(`/api/upload?name=${encodeURIComponent(file.name)}`, { method: "POST", body: file });
        Bus.send("addMedia", { type: f.type, src: f.path, name: file.name });
        busy("");
      } catch (err) {
        busy(`Could not upload ${file.name}: ${err.message}`);
        return;
      }
    }
  });

  $("search-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = $("search-q").value.trim();
    if (!q) return;
    const type = $("search-type").value;
    $("results").innerHTML = "";
    busy(`Searching "${q}"…`);
    try {
      const { results } = await api(`/api/search?q=${encodeURIComponent(q)}&type=${type}`);
      busy(results.length ? "" : "Nothing found – try other words.");
      $("results").innerHTML = results.map((r, i) => `
        <button class="result" data-i="${i}" title="${esc(r.title)}\n${esc(r.source)}${r.license ? " · " + esc(r.license) : ""}">
          <img src="${esc(r.thumb)}" alt="" loading="lazy" />
          ${r.type === "video" ? '<span class="play">▶</span>' : ""}
        </button>`).join("");
      $("results").onclick = async (ev) => {
        const b = ev.target.closest(".result");
        if (!b || b.disabled) return;
        const r = results[+b.dataset.i];
        b.disabled = true;
        if (await addFromLink(r.url, r.title)) b.classList.add("added");
        b.disabled = false;
      };
    } catch (err) {
      busy(`Search failed: ${err.message}`);
    }
  });
  $("google").addEventListener("click", (e) => {
    e.preventDefault();
    const q = $("search-q").value.trim();
    window.open(`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`, "_blank");
  });
  $("link-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const url = $("link-url").value.trim();
    if (url && (await addFromLink(url))) $("link-url").value = "";
  });
  $("camera-add").addEventListener("click", () => {
    const label = $("camera-select").value;
    if (label) Bus.send("addMedia", { type: "camera", label, name: label });
  });

  $("sources").addEventListener("click", (e) => {
    const li = e.target.closest("li[data-id]");
    const b = e.target.closest("button");
    if (!li || !b) return;
    const id = li.dataset.id;
    const s = state.media.sources.find((x) => x.id === id);
    if (b.hasAttribute("data-mremove")) Bus.send("removeMedia", { id });
    else if (b.dataset.mact === "restart") Bus.send("restartMedia", { id });
    else if (b.dataset.mact === "muted" && s) {
      // unmuting at volume 0 would stay silent: go back to a normal volume
      const patch = { muted: !(s.muted || s.volume === 0) };
      if (!patch.muted && s.volume === 0) patch.volume = 0.8;
      Bus.send("updateMedia", { id, patch });
    } else if (b.dataset.mact && s) Bus.send("updateMedia", { id, patch: { [b.dataset.mact]: !s[b.dataset.mact] } });
  });
  $("sources").addEventListener("input", (e) => {
    if (e.target.dataset.opt !== "volume") return;
    const id = e.target.closest("li").dataset.id;
    Bus.send("updateMedia", { id, patch: { volume: +e.target.value, muted: false } });
  });
  $("sources").addEventListener("change", (e) => {
    const opt = e.target.dataset.opt;
    if (!opt) return;
    const id = e.target.closest("li").dataset.id;
    if (opt === "span") Bus.send("updateMedia", { id, patch: { span: e.target.value === "1" } });
    else if (opt === "fit") Bus.send("updateMedia", { id, patch: { fit: e.target.value } });
    e.target.blur();
  });

  // ---------- user actions ----------
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn || btn.disabled) return;
    btn.blur(); // so Space while playing goes to the game, not to this button again
    if (btn.dataset.add) Bus.send("addShape", { kind: btn.dataset.add });
    else if (btn.dataset.remove) Bus.send("removeShape", { uid: +btn.dataset.remove });
    else if (btn.dataset.act === "importLayout") $("import-file").click();
    else if (btn.dataset.act) Bus.send(btn.dataset.act);
  });

  $("shapes").addEventListener("click", (e) => {
    const row = e.target.closest("li[data-uid]");
    if (row && !e.target.closest("select, button")) Bus.send("select", { uid: +row.dataset.uid });
  });
  $("shapes").addEventListener("change", (e) => {
    if (!e.target.matches("select")) return;
    Bus.send("setRole", { uid: +e.target.closest("li").dataset.uid, role: e.target.value });
    e.target.blur();
  });
  $("game").addEventListener("change", (e) => {
    Bus.send("setGame", { game: e.target.value });
    e.target.blur();
  });
  $("outlines").addEventListener("change", (e) => Bus.send("outlines", { on: e.target.checked }));
  $("snap").addEventListener("change", (e) => Bus.send("snap", { on: e.target.checked }));

  $("import-file").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      Bus.send("importLayout", JSON.parse(await file.text()));
    } catch (err) {
      alert(`Could not read ${file.name}: ${err.message}`);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (!state || e.target.matches("select, input, textarea")) return;
    const playing = state.mode === "playing";
    if (playing && GAME_KEYS.has(e.key)) {
      e.preventDefault(); // no scrolling / button presses
      if (!e.repeat) Bus.send("key", { key: e.key, down: true });
    } else if (e.key === "Enter" && !playing) {
      e.preventDefault();
      Bus.send("start");
    } else if (e.key === "Escape" && playing) {
      Bus.send("stop");
    }
  });
  document.addEventListener("keyup", (e) => {
    if (state && state.mode === "playing" && GAME_KEYS.has(e.key)) Bus.send("key", { key: e.key, down: false });
  });

  // ---------- connection ----------
  Bus.connect("control").then(() => {
    Bus.send("hello");
    setInterval(() => {
      Bus.send("ping");
      if ($("pen-view").checked) Bus.send("penPreview", { on: true }); // e.g. after the projector reloads
      render(); // updates the "not connected" badge if the projector goes away
    }, 1500);
  });
})();
