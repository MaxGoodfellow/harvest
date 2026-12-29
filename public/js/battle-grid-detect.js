// Finds a grid that is already printed on a map: thin lines that return at a
// fixed distance, both ways. Every candidate spacing and offset is scored
// against the "thin line" profile of the columns and rows.
// Takes an ImageBitmap; returns {cell, ox, oy} in pixels, or null.
function detect(im) {
  const w0 = im.width,
    k = Math.min(1, 2400 / Math.max(w0, im.height)),
    W = Math.round(w0 * k),
    H = Math.round(im.height * k);
  if (W < 100 || H < 100) return null;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(im, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data,
    L = new Float32Array(W * H);
  for (let i = 0; i < L.length; i++) L[i] = (d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10;
  const px = new Float64Array(W),
    py = new Float64Array(H),
    pk = (a, b, m) => {
      const u = a - m,
        v = b - m;
      return u * v > 0 ? Math.min(25, Math.abs(u), Math.abs(v)) : 0;
    };
  for (let y = 3; y < H - 3; y++)
    for (let x = 3; x < W - 3; x++) {
      const i = y * W + x,
        m = L[i];
      px[x] += pk(L[i - 3], L[i + 3], m);
      py[y] += pk(L[i - 3 * W], L[i + 3 * W], m);
    }
  const prep = (P) => {
    const n = P.length,
      Q = P.map((v, i) => Math.max(v, P[i - 1] || 0, P[i + 1] || 0));
    const m = Q.reduce((a, b) => a + b) / n,
      cap = m * 4,
      R = Q.map((v) => Math.min(v, cap)),
      mm = R.reduce((a, b) => a + b) / n,
      sd = Math.sqrt(R.reduce((a, b) => a + (b - mm) ** 2, 0) / n) || 1;
    return R.map((v) => (v - mm) / sd);
  };
  const X = prep(px),
    Y = prep(py),
    best = (P, p) => {
      let z = -9,
        o = 0;
      for (let s = 0; s < p; s++) {
        let t = 0,
          n = 0;
        for (let i = s; i < P.length; i += p) {
          t += P[Math.round(i)] || 0;
          n++;
        }
        t /= Math.sqrt(n);
        if (t > z) {
          z = t;
          o = s;
        }
      }
      return [z, o];
    };
  let r = null;
  for (let p = Math.max(16, Math.floor(W / 100)); p <= Math.min(W, H) / 5; p += 0.25) {
    const a = best(X, p),
      b = best(Y, p),
      z = Math.min(a[0], b[0]) + (a[0] + b[0]) / 4;
    if (!r || z > r.z * (p % 1 ? 1.03 : 1)) r = { z, p, a: a[1], b: b[1], m: Math.min(a[0], b[0]) };
  }
  return r && r.m > 4.2 ? { cell: r.p / k, ox: r.a / k, oy: r.b / k } : null;
}

window.detectGrid = detect;
