// Shapes that can be projected. The control window adds/removes them at runtime; each one is
// a p5.mapper surface you drag onto a real object. What a shape does depends on the active
// game and the shape's role in it (see gameManager.js).
//
// width/height: resolution of the game buffer drawn onto the shape (pixels)
// points:       corners (poly) or anchors (bezier)
const SHAPE_KINDS = {
  quad:   { label: "Rectangle", width: 640, height: 400 },
  tri:    { label: "Triangle",  width: 400, height: 400 },
  poly:   { label: "Polygon",   width: 500, height: 500, points: 6 },
  bezier: { label: "Curve",     width: 500, height: 500, points: 5 },
};

// Used the very first time, when there is no saved layout.
const DEFAULT_LAYOUT = [{ kind: "quad" }];

const Surfaces = (() => {
  let nextUid = 1;

  /**
   * Creates a shape on the mapper.
   * spec = { kind, roles?, name?, points?, map? }  (map = saved p5.mapper JSON of this shape,
   *        roles = { gameId: roleId } chosen in the control window)
   * Returns { uid, name, kind, roles, width, height, map }.
   */
  function create(pMapper, spec, index = 0) {
    const kind = SHAPE_KINDS[spec.kind];
    if (!kind) throw new Error(`Unknown shape kind "${spec.kind}"`);
    const saved = spec.map;
    const points = saved && saved.points && spec.kind !== "bezier"
      ? saved.points.length
      : spec.points || kind.points;

    let map;
    switch (spec.kind) {
      case "quad":   map = pMapper.createQuadMap(kind.width, kind.height); fixQuadMesh(map); break;
      case "tri":    map = pMapper.createTriMap(kind.width, kind.height); break;
      case "poly":   map = pMapper.createPolyMap(points); break;
      case "bezier": map = pMapper.createBezierMap(points); break;
    }

    if (saved) {
      map.load(saved);
    } else {
      placeNearCentre(map, spec.kind, kind, index);
    }

    const uid = nextUid++;
    return {
      uid,
      name: spec.name || `${kind.label} ${uid}`,
      kind: spec.kind,
      roles: { ...(spec.roles || {}) },
      width: kind.width,
      height: kind.height,
      map,
    };
  }

  // New shapes appear in the middle of the canvas (WEBGL origin = centre), slightly
  // offset from each other so they don't stack exactly.
  function placeNearCentre(map, kindName, kind, index) {
    const off = 40 * (index % 6);
    const half = { quad: [kind.width / 2, kind.height / 2], tri: [kind.width / 2, kind.height / 2],
                   poly: [200, 200], bezier: [0, 0] }[kindName];
    map.x = -half[0] + off;
    map.y = -half[1] + off;
  }

  /** Takes the shape off the mapper. */
  function remove(pMapper, shape) {
    const i = pMapper.surfaces.indexOf(shape.map);
    if (i >= 0) pMapper.surfaces.splice(i, 1);
    if (pMapper.selected === shape.map) pMapper.selected = null;
    if (pMapper.dragged === shape.map) pMapper.dragged = null;
  }

  /** What is stored in the layout file for one shape. */
  function toJson(shape) {
    return { name: shape.name, kind: shape.kind, roles: shape.roles, map: shape.map.getJson() };
  }

  return { create, remove, toJson };
})();

/**
 * Works around two p5.mapper 1.1.0 QuadMap bugs:
 *  - the constructor builds the mesh before resX/resY exist, so a new quad has a NaN
 *    mesh and is invisible until a saved layout is loaded;
 *  - mesh UVs run 0..(res-1)/res, so the right/bottom 5% of the texture is cut off.
 * The corrected u/v are stored on save, so loaded layouts keep the fix.
 */
function fixQuadMesh(map) {
  const n = map.res;
  map.mesh.forEach((mp, i) => {
    mp.u = (i % n) / (n - 1);
    mp.v = Math.floor(i / n) / (n - 1);
    mp.x = mp.u * map.width;
    mp.y = mp.v * map.height;
  });
  map.calculateMesh();
}
