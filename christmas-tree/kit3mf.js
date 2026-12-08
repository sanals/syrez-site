// A Bambu Studio project (.3mf) read in the browser: its plates, each object's name and colours, and where each
// sits in the thing put together (the project's <assemble> items, docs/48 section 4). The file never leaves the
// browser. Returns the page's model: {title, sub, plates, shapes, pieces, frames} (guide.js `show`).
const text = new TextDecoder();

// ---- the zip ----------------------------------------------------------------------------------------------------
export function unzip(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf);
  let end = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new KitError("notzip");
  const files = new Map();
  let p = v.getUint32(end + 16, true);
  for (let k = v.getUint16(end + 10, true); k > 0; k--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new KitError("notzip");
    const method = v.getUint16(p + 10, true), crc = v.getUint32(p + 16, true), size = v.getUint32(p + 20, true), full = v.getUint32(p + 24, true), nl = v.getUint16(p + 28, true);
    const off = v.getUint32(p + 42, true);
    if (size === 0xffffffff || off === 0xffffffff) throw new KitError("big");
    files.set(text.decode(u8.subarray(p + 46, p + 46 + nl)).replace(/^\//, ""), { method, crc, size, full, off });
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return {
    has: (name) => files.has(name),
    names: () => [...files.keys()],
    // a file as it lies in the zip, still packed: copied as it is into a file written anew (topup.js)
    packed(name) {
      const f = files.get(name);
      const at = f.off + 30 + v.getUint16(f.off + 26, true) + v.getUint16(f.off + 28, true);
      return { method: f.method, crc: f.crc, full: f.full, data: u8.subarray(at, at + f.size) };
    },
    async read(name) {
      const f = files.get(name.replace(/^\//, ""));
      if (!f) return null;
      const at = f.off + 30 + v.getUint16(f.off + 26, true) + v.getUint16(f.off + 28, true);
      const raw = u8.subarray(at, at + f.size);
      if (f.method === 0) return text.decode(raw);
      if (f.method !== 8 || typeof DecompressionStream === "undefined") throw new KitError("browser");
      const out = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return text.decode(await new Response(out).arrayBuffer());
    },
  };
}

export class KitError extends Error {}

// ---- small readers ----------------------------------------------------------------------------------------------
const ENT = { quot: '"', apos: "'", lt: "<", gt: ">", amp: "&" };
const plain = (s) => s.replace(/&(quot|apos|lt|gt|amp);/g, (_, k) => ENT[k]);
function attr(tag, key) { const m = tag.match(new RegExp(`(?:^|\\s)${key}="([^"]*)"`)); return m ? plain(m[1]) : null; }
function meta(block, key) { const m = block.match(new RegExp(`<metadata key="${key}" value="([^"]*)"`)); return m ? plain(m[1]) : null; }
function numbers(s, n) { const a = (s || "").trim().split(/\s+/).map(Number); return a.length === n && a.every(Number.isFinite) ? a : null; }

// 3MF's 12 numbers (the turn's columns, then the move) as a 4 by 4, row by row.
function frame12(t) {
  const n = numbers(t, 12) || [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  return [n[0], n[3], n[6], n[9], n[1], n[4], n[7], n[10], n[2], n[5], n[8], n[11], 0, 0, 0, 1];
}
function apply(m, x, y, z) { return [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]]; }

// The objects of one model file: id -> {mesh: {points, faces, paint}} or {parts: [{path, id, frame}]}.
function objects(xml, path) {
  const got = new Map();
  for (const m of xml.matchAll(/<object\b([^>]*)>([\s\S]*?)<\/object>/g)) {
    const id = attr(m[1], "id"), body = m[2];
    if (body.includes("<mesh")) {
      const pts = [], faces = [], paint = [];
      for (const v of body.matchAll(/<vertex\b([^>]*)\/>/g)) {
        const q = v[1].match(/x="([^"]+)"\s+y="([^"]+)"\s+z="([^"]+)"/);
        if (q) pts.push(+q[1], +q[2], +q[3]); else pts.push(+attr(v[1], "x"), +attr(v[1], "y"), +attr(v[1], "z"));
      }
      for (const t of body.matchAll(/<triangle\b([^>]*)\/>/g)) {
        const q = t[1].match(/v1="(\d+)"\s+v2="(\d+)"\s+v3="(\d+)"/);
        if (q) faces.push(+q[1], +q[2], +q[3]); else faces.push(+attr(t[1], "v1"), +attr(t[1], "v2"), +attr(t[1], "v3"));
        const c = t[1].match(/paint_color="([0-9A-Fa-f]+)"/);
        paint.push(c ? painted(c[1]) : 0);
      }
      got.set(id, { mesh: { points: new Float32Array(pts), faces: Uint32Array.from(faces), paint } });
    } else {
      const parts = [];
      for (const c of body.matchAll(/<component\b([^>]*)\/>/g)) {
        parts.push({ path: attr(c[1], "p:path") || path, id: attr(c[1], "objectid"), frame: frame12(attr(c[1], "transform")) });
      }
      got.set(id, { parts });
    }
  }
  return got;
}

// Bambu's mark for a whole face painted with one filament: "4", "8", then "0C", "1C" ... (0: the part's own; a face
// a brush split is drawn in the part's own colour).
function painted(code) {
  const c = code.toUpperCase();
  if (c === "4") return 1;
  if (c === "8") return 2;
  const m = c.match(/^([0-9A-F])C$/);
  return m ? parseInt(m[1], 16) + 3 : 0;
}

// ---- colour names -------------------------------------------------------------------------------------------------
const NAMED = [["white", "#f4f4f2"], ["green", "#2e7d4f"], ["dark green", "#1f4d33"], ["light green", "#8bc34a"], ["brown", "#8b5a2b"],
  ["red", "#c62828"], ["gold", "#c9a227"], ["yellow", "#f2d21b"], ["orange", "#ef7d1a"], ["black", "#222222"], ["grey", "#8a8a8a"],
  ["silver", "#c4c7cc"], ["blue", "#1e5aa8"], ["light blue", "#7ec8e3"], ["pink", "#f4a6c1"], ["purple", "#7b3fa0"], ["beige", "#e3cfa6"]];
function rgb(h) { const n = parseInt(h.replace("#", "").slice(0, 6), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
export function colourName(hex) {
  const [r, g, b] = rgb(hex);
  let best = "", d = Infinity;
  for (const [name, h] of NAMED) { const [x, y, z] = rgb(h); const e = 2 * (r - x) ** 2 + 4 * (g - y) ** 2 + 3 * (b - z) ** 2; if (e < d) { d = e; best = name; } }
  return best;
}

// ---- the project ------------------------------------------------------------------------------------------------
// loose: a file that does not say where its pieces go is read all the same, for its pieces alone (the kit a visitor
// already printed, compared with the one shown: compare.js).
export async function readKit(buf, fileName, loose = false) {
  let zip;
  try { zip = unzip(buf); } catch (e) { throw e instanceof KitError ? e : new KitError("notzip"); }
  const mainPath = "3D/3dmodel.model";
  const main = await zip.read(mainPath);
  if (!main) throw new KitError("not3mf");
  const settings = (await zip.read("Metadata/model_settings.config")) || "";
  let colours = [];
  try { colours = JSON.parse((await zip.read("Metadata/project_settings.config")) || "{}").filament_colour || []; } catch { /* the default colours */ }
  if (!colours.length) colours = ["#2e7d4f"];

  // what Bambu Studio says of each object: its name, its filament and its parts' filaments
  const said = new Map();
  for (const m of settings.matchAll(/<object id="(\d+)">([\s\S]*?)<\/object>/g)) {
    const own = m[2].split("<part")[0], parts = new Map(), partNames = [];
    for (const p of m[2].matchAll(/<part id="(\d+)"[^>]*>([\s\S]*?)<\/part>/g)) { parts.set(p[1], +(meta(p[2], "extruder") || 0)); partNames.push(meta(p[2], "name")); }
    said.set(m[1], { name: meta(own, "name"), filament: +(meta(own, "extruder") || 1), parts, partNames });
  }
  const plateOf = new Map(), plates = [];
  for (const m of settings.matchAll(/<plate>([\s\S]*?)<\/plate>/g)) {
    const n = +(meta(m[1], "plater_id") || plates.length + 1);
    plates[n - 1] = { name: meta(m[1], "plater_name") || "", ids: [] };
    for (const o of m[1].matchAll(/<metadata key="object_id" value="(\d+)"/g)) { plateOf.set(o[1], n); plates[n - 1].ids.push(o[1]); }
  }
  let items = [...settings.matchAll(/<assemble_item\b([^>]*)\/>/g)].map((m) => ({ id: attr(m[1], "object_id"), frame: frame12(attr(m[1], "transform")) }));
  const files = new Map([[mainPath, objects(main, "/" + mainPath)]]);
  if (!items.length && loose) {
    // A print file lays pieces in a row as one object, to print them a row at a time ("7 small tips", "Trunk
    // pieces 3 to 4"): several meshes set down side by side. Each is a piece here (`only`: which of the row).
    for (const id of plates.flatMap((p) => (p ? p.ids : []))) {
      const row = files.get(mainPath).get(id)?.parts || [];
      if (row.length > 1) row.forEach((_, only) => items.push({ id, frame: frame12(""), only }));
      else items.push({ id, frame: frame12("") });
    }
  }
  if (!items.length) throw new KitError("noassemble");
  async function file(path) {
    const key = path.replace(/^\//, "");
    if (!files.has(key)) { const xml = await zip.read(key); files.set(key, xml ? objects(xml, "/" + key) : new Map()); }
    return files.get(key);
  }

  // a shape: the meshes of an object with their filaments, in the pose it prints in; alike objects share one
  const shapeAt = new Map(), shapes = [], pieces = [], frames = [], sources = [];     // sources: the object and row place of each piece
  for (const it of items) {
    const top = files.get(mainPath).get(it.id);
    if (!top) continue;
    const told = said.get(it.id) || { name: `piece ${it.id}`, filament: 1, parts: new Map(), partNames: [] };
    const whole = top.mesh ? [{ path: "/" + mainPath, id: it.id, frame: null, mesh: top.mesh }] : top.parts;
    const parts = it.only == null ? whole : [{ ...whole[it.only], frame: null }];
    const info = it.only == null ? told : { ...told, name: told.partNames[it.only] || told.name };
    const key = [info.name, info.filament, ...parts.map((p) => `${p.path}#${p.id}:${p.frame}:${info.parts.get(p.id) || ""}`)].join("|");
    if (!shapeAt.has(key)) {
      const meshes = [];
      for (const p of parts) {
        const mesh = p.mesh || (await file(p.path)).get(p.id)?.mesh;
        if (mesh) meshes.push({ mesh, frame: p.frame, filament: info.parts.get(p.id) || info.filament });
      }
      if (!meshes.length) continue;
      shapeAt.set(key, shapes.length);
      shapes.push(shape(info.name || `piece ${it.id}`, meshes, colours));
    }
    const s = shapeAt.get(key);
    shapes[s].count += 1;
    pieces.push([s, plateOf.get(it.id) || 1]);
    frames.push(it.frame);
    sources.push({ id: it.id, only: it.only == null ? null : it.only });
  }
  if (!pieces.length) throw new KitError("noassemble");

  // alike names in other colours told apart: "small tip (white)"
  const byName = new Map();
  shapes.forEach((s) => byName.set(s.name, (byName.get(s.name) || new Set()).add(s.colourWords)));
  shapes.forEach((s) => { if (byName.get(s.name).size > 1) s.name = `${s.name} (${s.colourWords})`; });

  const used = new Set(pieces.map((p) => p[1]));
  const plateRows = [];
  for (let n = 1; n <= Math.max(plates.length, ...used); n++) {
    const ks = pieces.filter((p) => p[1] === n);
    const words = [...new Set(ks.flatMap((p) => shapes[p[0]].colourList))];
    plateRows.push({ name: plates[n - 1]?.name || `Plate ${n}`, pieces: ks.length, colours: words.length ? words : ["no pieces"] });
  }
  const shown = plateRows.length;
  return {
    title: "Your Christmas tree file",
    sub: `${pieces.length} pieces on ${shown} plates, read from your file ${fileName}. Plate numbers and names are those in that file.`,
    plates: plateRows, shapes, pieces, frames, sources,
  };
}

function shape(name, meshes, colours) {
  let np = 0, nf = 0;
  for (const m of meshes) { np += m.mesh.points.length; nf += m.mesh.faces.length; }
  const position = new Float32Array(np), faces = new Uint32Array(nf), filament = new Uint8Array(nf / 3);
  let p = 0, f = 0;
  for (const { mesh, frame, filament: own } of meshes) {
    const base = p / 3;
    for (let i = 0; i < mesh.points.length; i += 3) {
      const q = frame ? apply(frame, mesh.points[i], mesh.points[i + 1], mesh.points[i + 2]) : [mesh.points[i], mesh.points[i + 1], mesh.points[i + 2]];
      position[p++] = q[0]; position[p++] = q[1]; position[p++] = q[2];
    }
    for (let i = 0; i < mesh.faces.length; i += 3) {
      filament[f / 3] = mesh.paint[i / 3] || own;
      faces[f++] = mesh.faces[i] + base; faces[f++] = mesh.faces[i + 1] + base; faces[f++] = mesh.faces[i + 2] + base;
    }
  }
  // faces in runs, a run a filament
  const order = [...new Set(filament)].sort((a, b) => a - b), index = new Uint32Array(nf), runs = [];
  let at = 0;
  for (const n of order) {
    const from = at;
    for (let t = 0; t < filament.length; t++) if (filament[t] === n) { index[at++] = faces[3 * t]; index[at++] = faces[3 * t + 1]; index[at++] = faces[3 * t + 2]; }
    runs.push([from, at - from, colours[(n - 1) % colours.length] || "#2e7d4f"]);
  }
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < position.length; i += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], position[i + a]); hi[a] = Math.max(hi[a], position[i + a]); }
  const colourList = [...new Set(runs.map((r) => colourName(r[2])))];
  return {
    name, count: 0, position, index, runs, colourList, colourWords: colourList.join(" and "),
    tall: Math.round((hi[2] - lo[2]) * 10) / 10, across: Math.round(Math.max(hi[0] - lo[0], hi[1] - lo[1]) * 10) / 10,
  };
}
