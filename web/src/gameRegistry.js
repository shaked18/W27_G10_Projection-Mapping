// Every game file registers itself here. Load order in index.html: registry -> games -> manager.
//
// One game runs on the whole wall. Each shape has a role in it (chosen in the control window).
//
// def = {
//   id, name,
//   description: "one line for the control window",
//   help: "keys, shown while playing",
//   roles: [{ id, label, color }],   // first = default role for new shapes
//   autoRoles?(shapes) -> { uid: roleId }   // roles for shapes the user hasn't set
//   validate?(shapes) -> null | "why the game can't start"
//   shapeColors?(shapes) -> { uid: "#rrggbb" }  // own colour per shape (default: role colour)
//   liveRoles?: true                         // roles can change while it runs (Media)
//   ensureShapes?(api)                       // add shapes the game can't do without (Draw tool bar)
//   drawSetup?(shape, surface) -> bool       // own setup picture for a shape (surface(w, h) -> pg)
//   (roles may be a getter when they change, like the Media sources)
//   create(ctx) -> instance
// }
//
// ctx = {
//   shapes:      [{ uid, name, kind, role, outline() }]  outline in canvas pixels, live
//   isDown(key): is a key held (key names as KeyboardEvent.key: "ArrowLeft", " ", ...)
//   mouse():     { x, y, down, moved } mouse on the projector canvas (moved = since last frame)
//   calibration: camera <-> projector mapping (see calibration/markerCalibration.js)
// }
//
// instance = {
//   update(dt),           // dt in seconds
//   draw(out),            // out.surface(shape, w, h) -> 2D p5.Graphics warped onto that shape
//                         // out.wall(shapes)         -> 2D p5.Graphics the size of the canvas
//                         //                             (canvas pixels), shown only inside
//                         //                             the given shapes
//   onKey?(key, down),    // key pressed/released (from the projector or control window)
//   dispose?(),
// }
const GameRegistry = (() => {
  const games = [];

  function register(def) {
    if (!def || !def.id || typeof def.create !== "function" || !Array.isArray(def.roles) || !def.roles.length) {
      throw new Error("GameRegistry.register needs { id, name, roles: [...], create }");
    }
    if (games.some((g) => g.id === def.id)) throw new Error(`Game id "${def.id}" registered twice`);
    games.push(def);
  }

  const get = (id) => games.find((g) => g.id === id) || null;
  const list = () => games.slice();

  return { register, get, list };
})();
