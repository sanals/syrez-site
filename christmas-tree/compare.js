// Two kits compared: which pieces of the one to build are already in the one that was printed (docs/48 section 9).
// A piece is told by its mesh, never by its name: the same piece is named by its place ("long fork", "long fork (for
// the top of a long fork)") and a name can be kept while the piece changes. Both kits are the page's model
// (guide.js `show`): {plates, shapes: [{name, count, position, index, runs}], pieces: [[shape, plate]]}.
import { colourName } from "./kit3mf.js";

// What a mesh measures, in the pose it prints in. None of it moves when the piece is moved on its plate; the middle
// of its skin, from the box's corner, tells a piece from its mirror image.
export function measure(s) {
  if (s.sig) return s.sig;
  const p = s.position, ix = s.index, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[i + a]); hi[a] = Math.max(hi[a], p[i + a]); }
  let vol = 0, area = 0, cx = 0, cy = 0, cz = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const a = 3 * ix[t], b = 3 * ix[t + 1], c = 3 * ix[t + 2];
    const ax = p[a] - lo[0], ay = p[a + 1] - lo[1], az = p[a + 2] - lo[2];
    const bx = p[b] - lo[0], by = p[b + 1] - lo[1], bz = p[b + 2] - lo[2];
    const x = p[c] - lo[0], y = p[c + 1] - lo[1], z = p[c + 2] - lo[2];
    const nx = (by - ay) * (z - az) - (bz - az) * (y - ay), ny = (bz - az) * (x - ax) - (bx - ax) * (z - az), nz = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    const ar = Math.hypot(nx, ny, nz) / 2;
    area += ar;
    cx += ar * (ax + bx + x) / 3; cy += ar * (ay + by + y) / 3; cz += ar * (az + bz + z) / 3;
    vol += (ax * (by * z - bz * y) - ay * (bx * z - bz * x) + az * (bx * y - by * x)) / 6;
  }
  const q = area || 1;
  // colours by name, with the faces each takes: a piece with more snow painted on it is another piece
  const colour = s.runs.map((r) => `${colourName(r[2])}:${r[1] / 3}`).sort().join(" ");
  return (s.sig = { faces: ix.length / 3, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], vol, area, mid: [cx / q, cy / q, cz / q], colour });
}

// Alike: as many faces, and every measure within what a file's rounding moves it (a prepared guide keeps its points
// on a 0.01 mm grid; two print files of one piece agree to the last digit).
const NEAR = 0.06, SHARE = 0.006;
function alike(a, b) {
  if (a.faces !== b.faces) return false;
  for (let i = 0; i < 3; i++) if (Math.abs(a.size[i] - b.size[i]) > NEAR || Math.abs(a.mid[i] - b.mid[i]) > NEAR) return false;
  return Math.abs(a.vol - b.vol) <= SHARE * Math.abs(b.vol) + 1 && Math.abs(a.area - b.area) <= SHARE * b.area + 1;
}

// want: the kit to build; have: the kit printed. anyColour: a piece of the same mesh in another colour counts.
// Returns {owned: per piece of want, 1 where it is already printed; need, have, print; shapes: per shape of want
// {need, have, print}; plates: per plate of want {pieces, print, leave: [[shape, n]]}; other: the pieces more that
// anyColour would give; spare: [[name, n]], printed pieces this kit has no place for}.
export function compare(want, have, anyColour) {
  const kinds = [];                       // meshes met, either kit
  const kind = (s) => { const g = measure(s); let k = kinds.findIndex((o) => alike(o, g)); if (k < 0) k = kinds.push(g) - 1; return k; };
  const wk = want.shapes.map(kind), hk = have.shapes.map(kind);
  const exact = new Map(), names = new Map();          // "mesh|colours" -> printed pieces left; its name in the printed kit
  have.shapes.forEach((s, i) => {
    if (!s.count) return;
    const key = `${hk[i]}|${measure(s).colour}`;
    exact.set(key, (exact.get(key) || 0) + s.count);
    if (!names.has(key)) names.set(key, s.name);
  });

  const n = want.pieces.length, owned = new Uint8Array(n);
  // One round: pieces of a pool taken a whole plate at a time while the pool lasts, so plates are skipped whole
  // where they can be, then what is left of the pool goes to the first plates still open.
  function take(keyOf, pool) {
    const by = new Map();                               // key -> plate -> pieces not owned yet
    want.pieces.forEach((r, k) => {
      if (owned[k]) return;
      const key = keyOf(r[0]);
      if (!pool.get(key)) return;
      if (!by.has(key)) by.set(key, new Map());
      const plates = by.get(key);
      if (!plates.has(r[1])) plates.set(r[1], []);
      plates.get(r[1]).push(k);
    });
    let got = 0;
    for (const [key, plates] of by) {
      let left = pool.get(key);
      const order = [...plates.keys()].sort((a, b) => a - b), open = [];
      for (const pl of order) { const ks = plates.get(pl); if (ks.length <= left) { for (const k of ks) owned[k] = 1; left -= ks.length; got += ks.length; } else open.push(pl); }
      for (const pl of open) for (const k of plates.get(pl)) { if (!left) break; owned[k] = 1; left--; got++; }
      pool.set(key, left);
    }
    return got;
  }
  take((s) => `${wk[s]}|${measure(want.shapes[s]).colour}`, exact);

  // the same mesh in another colour: what is left of every colour, pooled by mesh
  const loose = new Map();
  for (const [key, left] of exact) { const g = +key.split("|")[0]; loose.set(g, (loose.get(g) || 0) + left); }
  let other = 0;
  if (anyColour) {
    const before = new Map(loose);
    take((s) => wk[s], loose);
    for (const [key, left] of exact) {                  // the printed pieces a colour gave up, first from the fullest pool
      const g = +key.split("|")[0], gone = Math.min(left, before.get(g) - loose.get(g));
      exact.set(key, left - gone);
      before.set(g, before.get(g) - gone);
    }
  } else {
    const wantLeft = new Map();
    want.pieces.forEach((r, k) => { if (!owned[k]) wantLeft.set(wk[r[0]], (wantLeft.get(wk[r[0]]) || 0) + 1); });
    for (const [g, m] of wantLeft) other += Math.min(m, loose.get(g) || 0);
  }

  const shapes = want.shapes.map(() => ({ need: 0, have: 0, print: 0 }));
  const plates = want.plates.map(() => ({ pieces: 0, print: 0, left: new Map() }));
  want.pieces.forEach((r, k) => {
    const s = shapes[r[0]], p = plates[r[1] - 1];
    s.need++; p.pieces++;
    if (owned[k]) { s.have++; p.left.set(r[0], (p.left.get(r[0]) || 0) + 1); } else { s.print++; p.print++; }
  });
  for (const p of plates) { p.leave = [...p.left]; delete p.left; }
  const spare = [];
  for (const [key, left] of exact) if (left) spare.push([names.get(key), left]);
  const print = shapes.reduce((t, s) => t + s.print, 0);
  return { owned, need: n, have: n - print, print, shapes, plates, other, spare };
}
