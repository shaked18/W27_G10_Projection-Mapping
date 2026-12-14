// Images, videos and cameras for the Media mode (games/media.js).
//
// A *source* is one picture, video or camera. Every shape picks a source as its role, so all
// shapes with the same source show the same media (one video element: always in sync), and
// shapes with different sources show different media. Per source:
//   span  – true: one picture stretched over the whole group of shapes (each shows its part)
//           false: every shape shows the whole picture
//   fit   – "cover" (fill, crop the rest) | "contain" (all of it, black bars) | "stretch"
//   video – volume 0..1, muted, loop, paused
// Files live in web/media/ (put there by launch.py: upload, download from a link, search).
const MediaLibrary = (() => {
  const COLOURS = ["#ff8a3c", "#3cd4ff", "#ff4fa3", "#a6ff4f", "#ffd23c", "#9d7bff", "#3cffb4", "#ff5a5a"];
  const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let sources = [];
  let playing = false;   // the Media mode is running (Start)
  let cameras = [];      // labels of the projector's cameras
  const listeners = [];

  const changed = () => listeners.forEach((fn) => fn());
  const onChange = (fn) => listeners.push(fn);
  const get = (id) => sources.find((s) => s.id === id) || null;

  function nextId() {
    let n = 1;
    while (sources.some((s) => s.id === `m${n}`)) n++;
    return `m${n}`;
  }
  function nextLetter() {
    return LETTERS.split("").find((l) => !sources.some((s) => s.letter === l)) || "?";
  }

  /** spec: { type: "image"|"video"|"camera", src (file path) | label (camera), name, ...options } */
  function add(spec) {
    const letter = spec.letter && !sources.some((s) => s.letter === spec.letter) ? spec.letter : nextLetter();
    const source = {
      id: spec.id && !get(spec.id) ? spec.id : nextId(),
      letter,
      color: COLOURS[LETTERS.indexOf(letter) % COLOURS.length] || COLOURS[0],
      type: spec.type,
      src: spec.src || "",
      label: spec.label || "",
      name: spec.name || spec.label || (spec.src || "").split("/").pop() || spec.type,
      span: spec.span !== undefined ? !!spec.span : true,
      fit: ["cover", "contain", "stretch"].includes(spec.fit) ? spec.fit : "cover",
      volume: typeof spec.volume === "number" ? Math.max(0, Math.min(1, spec.volume)) : 0.8,
      muted: !!spec.muted,
      loop: spec.loop !== undefined ? !!spec.loop : true,
      paused: !!spec.paused,
      el: null, stream: null, ready: false, error: null,
    };
    sources.push(source);
    load(source);
    changed();
    return source;
  }

  function load(s) {
    s.ready = false;
    s.error = null;
    if (s.type === "image") {
      const img = new Image();
      img.onload = () => { s.ready = true; changed(); };
      img.onerror = () => { s.error = "could not load the image"; changed(); };
      img.src = s.src;
      s.el = img;
    } else if (s.type === "video") {
      const v = document.createElement("video");
      v.playsInline = true;
      v.preload = "auto";
      v.crossOrigin = "anonymous";
      v.onloadeddata = () => { s.ready = true; changed(); };
      v.onerror = () => { s.error = "could not play this video (try mp4 or webm)"; changed(); };
      v.src = s.src;
      s.el = v;
      applyVideo(s);
    } else if (s.type === "camera") {
      openCamera(s);
    }
  }

  async function openCamera(s) {
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
      const dev = devices.find((d) => d.label === s.label) || devices.find((d) => s.label && d.label.includes(s.label));
      if (!dev) throw new Error(`camera "${s.label}" not found`);
      s.stream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: dev.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
      });
      const v = document.createElement("video");
      v.playsInline = true;
      v.muted = true;
      v.srcObject = s.stream;
      v.onloadeddata = () => { s.ready = true; changed(); };
      await v.play();
      s.el = v;
    } catch (err) {
      s.error = err.message || String(err);
      changed();
    }
  }

  function applyVideo(s) {
    if (s.type !== "video" || !s.el) return;
    const v = s.el;
    v.loop = s.loop;
    v.volume = s.volume;
    v.muted = s.muted;
    const shouldPlay = playing && !s.paused;
    if (shouldPlay && v.paused) {
      v.play().catch(() => {
        // Without the launcher's autoplay flag, sound needs a click first: play muted then.
        if (!v.muted) { v.muted = true; v.play().catch(() => {}); }
      });
    } else if (!shouldPlay && !v.paused) {
      v.pause();
    }
  }

  function update(id, patch) {
    const s = get(id);
    if (!s) return;
    for (const k of ["span", "muted", "loop", "paused"]) if (k in patch) s[k] = !!patch[k];
    if ("volume" in patch) s.volume = Math.max(0, Math.min(1, +patch.volume || 0));
    if (["cover", "contain", "stretch"].includes(patch.fit)) s.fit = patch.fit;
    if (typeof patch.name === "string" && patch.name.trim()) s.name = patch.name.trim().slice(0, 60);
    applyVideo(s);
    changed();
  }

  function restart(id) {
    const s = get(id);
    if (s && s.type === "video" && s.el) s.el.currentTime = 0;
  }

  function remove(id) {
    const s = get(id);
    if (!s) return;
    release(s);
    sources = sources.filter((x) => x !== s);
    changed();
  }

  function release(s) {
    if (s.el && s.type === "video") { s.el.pause(); s.el.removeAttribute("src"); s.el.load(); }
    if (s.stream) s.stream.getTracks().forEach((t) => t.stop());
    s.el = null;
    s.stream = null;
  }

  function clear() {
    sources.forEach(release);
    sources = [];
    changed();
  }

  /** The Media mode started/stopped: videos play only while it runs. */
  function setPlaying(on) {
    playing = on;
    sources.forEach(applyVideo);
  }

  /** Space while playing: pause all videos, or play them all if all are paused. */
  function togglePauseAll() {
    const videos = sources.filter((s) => s.type === "video");
    const pause = videos.some((s) => !s.paused);
    videos.forEach((s) => { s.paused = pause; applyVideo(s); });
    changed();
  }

  /** The drawable element and its size, or null while loading. */
  function frame(s) {
    if (!s || !s.el || s.error) return null;
    const el = s.el;
    if (s.type === "image") return el.complete && el.naturalWidth ? { el, w: el.naturalWidth, h: el.naturalHeight } : null;
    return el.readyState >= 2 && el.videoWidth ? { el, w: el.videoWidth, h: el.videoHeight } : null;
  }

  async function refreshCameras() {
    try {
      const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput" && d.label);
      const labels = list.map((d) => d.label);
      if (JSON.stringify(labels) !== JSON.stringify(cameras)) { cameras = labels; changed(); }
    } catch { /* no camera API */ }
  }

  // roles for the Media mode: one per source, plus Off
  function roles() {
    return sources
      .map((s) => ({ id: s.id, label: `${s.letter} · ${short(s.name, 22)}`, color: s.color }))
      .concat([{ id: "off", label: "Off", color: "#555555" }]);
  }

  const short = (t, n) => (t.length > n ? t.slice(0, n - 1) + "…" : t);

  function state() {
    return {
      cameras,
      sources: sources.map((s) => ({
        id: s.id, letter: s.letter, color: s.color, type: s.type, name: s.name, src: s.src,
        span: s.span, fit: s.fit, volume: s.volume, muted: s.muted, loop: s.loop, paused: s.paused,
        ready: s.ready, error: s.error,
      })),
    };
  }

  function toJson() {
    return sources.map((s) => ({
      id: s.id, letter: s.letter, type: s.type, src: s.src, label: s.label, name: s.name,
      span: s.span, fit: s.fit, volume: s.volume, muted: s.muted, loop: s.loop, paused: s.paused,
    }));
  }

  function fromJson(list) {
    clear();
    (list || []).forEach((spec) => add(spec));
  }

  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener("devicechange", refreshCameras);
  }

  return {
    add, update, restart, remove, clear, get, frame, roles, state, toJson, fromJson,
    setPlaying, togglePauseAll, refreshCameras, onChange,
    get sources() { return sources; },
  };
})();
