// Small plane-to-plane homography helpers (no dependencies).
// A homography H is a 3x3 matrix stored row-major as an array of 9 numbers.
const Homography = (() => {
  // Solve A x = b (n x n) with Gaussian elimination and partial pivoting.
  function solve(A, b) {
    const n = b.length;
    const M = A.map((row, i) => [...row, b[i]]);
    for (let c = 0; c < n; c++) {
      let pivot = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[pivot][c])) pivot = r;
      if (Math.abs(M[pivot][c]) < 1e-12) return null; // singular: points are degenerate
      [M[c], M[pivot]] = [M[pivot], M[c]];
      for (let r = c + 1; r < n; r++) {
        const f = M[r][c] / M[c][c];
        for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    const x = new Array(n).fill(0);
    for (let r = n - 1; r >= 0; r--) {
      let s = M[r][n];
      for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
      x[r] = s / M[r][r];
    }
    return x;
  }

  /**
   * Homography that maps src[i] -> dst[i]. Needs >= 4 point pairs {x, y};
   * with more than 4 it is a least-squares fit. Returns null if degenerate.
   */
  function fromPoints(src, dst) {
    if (src.length < 4 || src.length !== dst.length) return null;
    // Unknowns h0..h7 (h8 = 1). Each pair gives two linear equations.
    const rows = [];
    const rhs = [];
    for (let i = 0; i < src.length; i++) {
      const { x, y } = src[i];
      const { x: u, y: v } = dst[i];
      rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); rhs.push(u);
      rows.push([0, 0, 0, x, y, 1, -v * x, -v * y]); rhs.push(v);
    }
    // Normal equations (A^T A) h = A^T b
    const AtA = Array.from({ length: 8 }, () => new Array(8).fill(0));
    const Atb = new Array(8).fill(0);
    for (let r = 0; r < rows.length; r++) {
      for (let i = 0; i < 8; i++) {
        Atb[i] += rows[r][i] * rhs[r];
        for (let j = 0; j < 8; j++) AtA[i][j] += rows[r][i] * rows[r][j];
      }
    }
    const h = solve(AtA, Atb);
    return h ? [...h, 1] : null;
  }

  function apply(H, x, y) {
    const w = H[6] * x + H[7] * y + H[8];
    return { x: (H[0] * x + H[1] * y + H[2]) / w, y: (H[3] * x + H[4] * y + H[5]) / w };
  }

  function invert(H) {
    const [a, b, c, d, e, f, g, h, i] = H;
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-12) return null;
    const inv = [
      A, -(b * i - c * h), b * f - c * e,
      B, a * i - c * g, -(a * f - c * d),
      C, -(a * h - b * g), a * e - b * d,
    ].map((v) => v / det);
    return inv.map((v) => v / inv[8]);
  }

  /** Intersection of the diagonals of a quad (p0..p3 in cyclic order).
   *  This is the true centre of a square marker even under perspective. */
  function quadCenter(p) {
    const [a, b, c, d] = p;
    const d1x = c.x - a.x, d1y = c.y - a.y;
    const d2x = d.x - b.x, d2y = d.y - b.y;
    const den = d1x * d2y - d1y * d2x;
    if (Math.abs(den) < 1e-9) return { x: (a.x + b.x + c.x + d.x) / 4, y: (a.y + b.y + c.y + d.y) / 4 };
    const t = ((b.x - a.x) * d2y - (b.y - a.y) * d2x) / den;
    return { x: a.x + t * d1x, y: a.y + t * d1y };
  }

  return { fromPoints, apply, invert, quadCenter };
})();
