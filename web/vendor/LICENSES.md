# Vendored libraries

Unmodified local copies of the libraries below, so the app runs offline and doesn't
pick up upstream changes. To upgrade one, replace the file and test again.

| File | Package (npm) | License |
|---|---|---|
| `p5.min.js` | p5@1.11.13 (`lib/p5.min.js`) | LGPL-2.1, see `licenses/p5-LICENSE.txt` |
| `p5.mapper.min.js` | p5.mapper@1.1.0 (`dist/p5.mapper.min.js`) | MIT, see `licenses/p5.mapper-LICENSE.txt` |
| `aruco/cv.js`, `aruco/aruco.js` | js-aruco2@2.0.0 (`src/`) | MIT, see `licenses/js-aruco2-LICENSE.txt` |
| `../assets/fonts/Roboto.ttf` | from the p5.mapper examples | Apache-2.0 (Roboto font) |

Notes:
- Stay on p5 **1.x**. p5.mapper is written for the p5 1.x API.
- `p5.mapper.min.js` contains its own copy of p5 1.9.4 (it only uses it for `p5.Vector`).
  The console warning "p5.js seems to have been imported multiple times" comes from that
  copy and is harmless: p5's guard stops it from starting a second sketch.
- p5.mapper 1.1.0 has QuadMap bugs that `src/surfaces.js` works around (`fixQuadMesh`).
