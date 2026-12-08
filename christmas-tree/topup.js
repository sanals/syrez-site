// A print file of only the pieces still to print (docs/48 section 10): a copy of the tree's own print file with the
// pieces already printed taken out. Its rows, settings and plate order are kept; a plate left empty is dropped and
// the rest numbered again; a plate or row that lost pieces is named again from what is left on it. Only the two
// files that say what is where are written anew; every mesh and the print settings are copied as they lie.
import { unzip } from "./kit3mf.js";

const MODEL = "3D/3dmodel.model", SETTINGS = "Metadata/model_settings.config";
const text = new TextDecoder(), bytes = new TextEncoder();
const ENT = { quot: '"', apos: "'", lt: "<", gt: ">", amp: "&" };
const plain = (s) => s.replace(/&(quot|apos|lt|gt|amp);/g, (_, k) => ENT[k]);
const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

// kit: the print file read for its pieces (readKit(buf, name, true): `sources` gives each piece's object and row
// place); cmp: compare(kit, printed, anyColour). Returns {blob, plates: [{name, pieces}], pieces, skipped}, or null
// when nothing is left to print.
export async function topUp(buf, kit, cmp) {
  if (!cmp.print) return null;
  const zip = unzip(buf);
  let model = await zip.read(MODEL), settings = await zip.read(SETTINGS);

  // what each object is: its own name and its parts' names, in order
  const objects = new Map();
  for (const m of settings.matchAll(/<object id="(\d+)">([\s\S]*?)<\/object>/g)) {
    const own = m[2].split("<part")[0].match(/<metadata key="name" value="([^"]*)"/);
    const parts = [...m[2].matchAll(/<part id="\d+"[^>]*>([\s\S]*?)<\/part>/g)].map((p) => plain((p[1].match(/<metadata key="name" value="([^"]*)"/) || [])[1] || ""));
    objects.set(m[1], { name: own ? plain(own[1]) : "", parts });
  }
  const size = new Map();                                 // object -> pieces in it
  for (const s of kit.sources) size.set(s.id, (size.get(s.id) || 0) + 1);

  // Which of the alike pieces go: on each plate, whole objects first (a row printed before is a row less), the
  // largest that fits; what is left from the end of the last rows, so what stays lies together.
  const gone = new Map();                                 // object -> Set of row places taken out (null: the object)
  const take = (id, only) => { if (!gone.has(id)) gone.set(id, new Set()); gone.get(id).add(only); };
  cmp.plates.forEach((p, i) => {
    for (const [shape, n] of p.leave) {
      const on = new Map();                               // object -> its row places holding this shape, on this plate
      kit.pieces.forEach((r, k) => {
        if (r[0] !== shape || r[1] !== i + 1) return;
        const src = kit.sources[k];
        if (!on.has(src.id)) on.set(src.id, []);
        on.get(src.id).push(src.only);
      });
      let left = n;
      const whole = [...on].filter(([id, at]) => at.length === size.get(id)).sort((a, b) => b[1].length - a[1].length);
      for (const [id, at] of whole) if (at.length <= left) { at.forEach((o) => take(id, o)); left -= at.length; on.delete(id); }
      for (const [id, at] of [...on].reverse()) {
        for (const o of [...at].reverse()) { if (!left) break; take(id, o); left--; }
        if (!left) break;
      }
      if (left) throw new Error(`plate ${i + 1}: ${left} pieces could not be taken out`);
    }
  });
  const all = (id) => gone.has(id) && gone.get(id).size === size.get(id);

  // names: "6 small branch elbows" read for the plural of "small branch elbow"; a name with no plural seen takes an s
  const plural = new Map();
  for (const o of objects.values()) {
    const m = o.name.match(/^(\d+) (.+)$/);
    if (m && o.parts.length && o.parts.every((p) => p === o.parts[0])) plural.set(o.parts[0], m[2]);
  }
  // Counted by the plural, so "long fork" and "long fork (for the top of a long fork)", both "long forks" in their
  // rows, are 11 long forks; numbered pieces in a run are "trunk pieces 5 to 7", as the app names its plates.
  const say = (names) => {
    const order = [], seen = new Map();
    for (const n of names) {
      const m = n.match(/^(.+) (\d+) of (\d+)$/);
      const key = m ? `#${m[1]}|${m[3]}` : plural.get(n) || n + "s";
      if (!seen.has(key)) { seen.set(key, { one: n, k: 0, nums: [], m }); order.push(key); }
      const g = seen.get(key);
      g.k++;
      if (m) g.nums.push(+m[2]);
    }
    return order.map((key) => {
      const g = seen.get(key);
      if (g.k === 1) return g.one;
      if (!g.m) return `${g.k} ${key}`;
      const at = g.nums.sort((a, b) => a - b);
      return at.every((x, i) => !i || x === at[i - 1] + 1) ? `${g.m[1]}s ${at[0]} to ${at[at.length - 1]}` : at.map((x) => `${g.m[1]} ${x} of ${g.m[3]}`).join(" + ");
    }).join(" + ");
  };
  const left = (id) => {                                  // the part names an object keeps
    const o = objects.get(id) || { name: "", parts: [] }, g = gone.get(id);
    if (!o.parts.length) return g ? [] : [o.name];
    return o.parts.filter((_, i) => !(g && (g.has(i) || g.has(null))));
  };
  const named = new Map();                                // an object that lost pieces: its new name
  for (const id of gone.keys()) if (!all(id)) named.set(id, say(left(id)));

  // Plates lie in a grid in the project, a bed and a fifth apart, ceil(sqrt(plates)) to a row (Bambu Studio's
  // compute_colum_count and LOGICAL_PART_PLATE_GAP; read off the 36 and 61 cm kits); the slicer finds an object's
  // plate from where it lies. With plates dropped the grid is smaller, so every object kept is moved from its old
  // plate's place to its new one's. Without this the slicer refused the 36 cm file's plates 3 and 4 (2026-12-09).
  const order = [...settings.matchAll(/<plate>([\s\S]*?)<\/plate>/g)].map((m) => [...m[1].matchAll(/key="object_id" value="(\d+)"/g)].map((x) => x[1]));
  const stay = order.filter((ids) => ids.some((id) => !all(id)));
  let bed = [256, 256];
  try {
    const area = JSON.parse((await zip.read("Metadata/project_settings.config")) || "{}").printable_area;
    if (Array.isArray(area) && area.length) bed = [0, 1].map((k) => Math.max(...area.map((p) => +String(p).split("x")[k])));
  } catch { /* the A1's bed */ }
  const cols = (k) => Math.max(1, Math.ceil(Math.sqrt(k) - 1e-9));
  const cell = (i, c) => [(i % c) * bed[0] * 1.2, -Math.floor(i / c) * bed[1] * 1.2];
  const shift = new Map();
  order.forEach((ids, i) => {
    const j = stay.indexOf(ids);
    if (j < 0) return;
    const a = cell(i, cols(order.length)), b = cell(j, cols(stay.length));
    for (const id of ids) shift.set(id, [b[0] - a[0], b[1] - a[1]]);
  });

  // the model: objects and their build items gone, rows' components taken out, build items moved to their plate
  model = model.replace(/[ \t]*<object id="(\d+)"[\s\S]*?<\/object>[ \t]*\r?\n?/g, (blk, id) => {
    if (!gone.has(id)) return blk;
    if (all(id)) return "";
    let i = -1;
    return blk.replace(/[ \t]*<component\b[^>]*\/>[ \t]*\r?\n?/g, (c) => (++i, gone.get(id).has(i) ? "" : c));
  });
  model = model.replace(/[ \t]*<item objectid="(\d+)"[^>]*\/>[ \t]*\r?\n?/g, (it, id) => {
    if (all(id)) return "";
    const d = shift.get(id);
    if (!d || (!d[0] && !d[1])) return it;
    return it.replace(/transform="([^"]+)"/, (_, t) => {
      const v = t.trim().split(/\s+/).map(Number);
      v[9] += d[0];
      v[10] += d[1];
      return `transform="${v.map((x) => +x.toFixed(6)).join(" ")}"`;
    });
  });

  // the settings: the same objects and parts, then the plates: emptied ones dropped, the rest numbered again
  settings = settings.replace(/[ \t]*<object id="(\d+)">[\s\S]*?<\/object>[ \t]*\r?\n?/g, (blk, id) => {
    if (!gone.has(id)) return blk;
    if (all(id)) return "";
    let i = -1;
    return blk.replace(/[ \t]*<part id="\d+"[^>]*>[\s\S]*?<\/part>[ \t]*\r?\n?/g, (p) => (++i, gone.get(id).has(i) ? "" : p))
      .replace(/(<metadata key="name" value=")[^"]*(")/, `$1${xml(named.get(id))}$2`);
  });
  let n = 0, skipped = 0, count = 0;
  const plates = [];
  settings = settings.replace(/[ \t]*<plate>[\s\S]*?<\/plate>[ \t]*\r?\n?/g, (blk) => {
    const ids = [...blk.matchAll(/key="object_id" value="(\d+)"/g)].map((m) => m[1]);
    const kept = ids.filter((id) => !all(id));
    if (!kept.length) { skipped++; return ""; }
    n++;
    let out = blk.replace(/[ \t]*<model_instance>[\s\S]*?<\/model_instance>[ \t]*\r?\n?/g, (mi) => (all(mi.match(/key="object_id" value="(\d+)"/)[1]) ? "" : mi))
      .replace(/(key="plater_id" value=")\d+/, `$1${n}`);
    // A plate of one object says nothing of its order, as the app writes it (docs/47 section 19: "a plate of one
    // row says nothing").
    if (kept.length === 1) out = out.replace(/[ \t]*<metadata key="print_sequence" value="by object"\/>[ \t]*\r?\n?/, "");
    const was = (blk.match(/key="plater_name" value="([^"]*)"/) || [])[1];
    let name = was == null ? `Plate ${n}` : plain(was);
    if (ids.some((id) => gone.has(id))) {
      name = cap(say(kept.flatMap(left)));
      out = was == null ? out : out.replace(/(key="plater_name" value=")[^"]*/, `$1${xml(name)}`);
    }
    const pieces = kept.reduce((t, id) => t + left(id).length, 0);
    count += pieces;
    plates.push({ name, pieces });
    return out;
  });
  if (count !== cmp.print) throw new Error(`the file holds ${count} pieces, ${cmp.print} wanted`);

  const files = [];
  for (const name of zip.names()) {
    if (name === MODEL || name === SETTINGS) files.push(await packed(name, bytes.encode(name === MODEL ? model : settings)));
    else files.push({ name, ...zip.packed(name) });
  }
  return { blob: write(files), plates, pieces: count, skipped };
}

// ---- writing the zip --------------------------------------------------------------------------------------------
const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

async function packed(name, raw) {
  const crc = crc32(raw);
  if (typeof CompressionStream === "undefined") return { name, method: 0, crc, full: raw.length, data: raw };
  const out = new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return { name, method: 8, crc, full: raw.length, data: new Uint8Array(await new Response(out).arrayBuffer()) };
}

function write(files) {
  const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const parts = [], central = [];
  let at = 0;
  for (const f of files) {
    const name = bytes.encode(f.name), head = new DataView(new ArrayBuffer(30)), dir = new DataView(new ArrayBuffer(46));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true); head.setUint16(8, f.method, true);
    head.setUint16(10, time, true); head.setUint16(12, date, true); head.setUint32(14, f.crc, true);
    head.setUint32(18, f.data.length, true); head.setUint32(22, f.full, true); head.setUint16(26, name.length, true);
    dir.setUint32(0, 0x02014b50, true); dir.setUint16(4, 20, true); dir.setUint16(6, 20, true); dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, f.method, true); dir.setUint16(12, time, true); dir.setUint16(14, date, true); dir.setUint32(16, f.crc, true);
    dir.setUint32(20, f.data.length, true); dir.setUint32(24, f.full, true); dir.setUint16(28, name.length, true); dir.setUint32(42, at, true);
    parts.push(head, name, f.data);
    central.push(dir, name);
    at += 30 + name.length + f.data.length;
  }
  const size = central.reduce((t, c) => t + c.byteLength, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, size, true); end.setUint32(16, at, true);
  return new Blob([...parts, ...central, end], { type: "model/3mf" });
}
