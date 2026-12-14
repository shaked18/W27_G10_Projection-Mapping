// Saving/loading the layout: which shapes, where, their roles, and the selected game.
//
// - Saved automatically in the browser (localStorage) whenever something changes and when
//   you let go of a dragged point, so a reload restores it.
// - "Export layout" in the control window downloads layout.json; put it in web/maps/ to make
//   it the default for a fresh browser (e.g. another laptop), or load it with "Import layout".
const Layout = (() => {
  const KEY = "pm.layout";
  const DEFAULT_FILE = "maps/layout.json";

  function toJson() {
    return {
      version: 3,
      game: GameManager.gameId,
      media: MediaLibrary.toJson(),
      shapes: GameManager.shapes.map(Surfaces.toJson),
    };
  }

  function apply(json) {
    if (!json || !Array.isArray(json.shapes)) throw new Error("not a layout file");
    if (GameManager.mode === "playing") GameManager.setup();
    GameManager.clear();
    MediaLibrary.fromJson(json.media || []); // version 3: media sources (files stay in web/media/)
    // version 1 files had one game per shape instead of roles; the shapes still load
    json.shapes.forEach((s) => GameManager.addShape(s));
    // after the shapes, so a game's required shapes (Draw tool bar) are only added if missing
    if (json.game) GameManager.setGame(json.game);
  }

  function save() {
    localStorage.setItem(KEY, JSON.stringify(toJson()));
  }

  /** Startup: browser copy, else maps/layout.json, else the default shapes. */
  async function restore() {
    try {
      const stored = JSON.parse(localStorage.getItem(KEY));
      if (stored) return apply(stored), "browser";
    } catch (err) {
      console.warn("[layout] stored layout unreadable, ignoring", err);
    }
    try {
      const r = await fetch(DEFAULT_FILE, { cache: "no-store" });
      if (r.ok) return apply(await r.json()), DEFAULT_FILE;
    } catch (err) {
      console.warn(`[layout] could not read ${DEFAULT_FILE}`, err);
    }
    apply({ shapes: DEFAULT_LAYOUT });
    return "default";
  }

  /** Replace the whole layout (Import in the control window). */
  function replace(json) {
    apply(json);
    save();
  }

  return { save, restore, replace, toJson };
})();
