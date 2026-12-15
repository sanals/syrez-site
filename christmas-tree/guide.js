// Where each piece goes: a kit put together, a piece under the pointer named with the plate it prints on.
// Data: models/<id>/guide.json + guide.bin (pmg/generators/tree/guide.py; the format: docs/48-assembly-guide.md),
// or a print file (.3mf) the visitor opens, read in the browser by kit3mf.js from its <assemble> items.
import * as THREE from "three";
import { OrbitControls } from "three/addons/OrbitControls.js";
import { readKit, KitError } from "./kit3mf.js";
import { compare } from "./compare.js";
import { topUp } from "./topup.js";

// Visit counting: a no-op unless the hosting copy loads Google Analytics (syrez-site's update script adds the tag;
// this repo's page never does). Never breaks the page; never sends a file name or anything a visitor typed.
function track(name, params) { try { if (typeof window.gtag === "function") window.gtag("event", name, params || {}); } catch (e) { /* ignore */ } }
let finished = null;  // the guide whose last build step was already counted

const $ = (id) => document.getElementById(id);
const LIT = new THREE.Color("#f08a24"), PICK = new THREE.Color("#2f6fd6"), PALE = new THREE.Color("#f3bd84"), PAPER = new THREE.Color("#ebe7df");
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
const query = new URLSearchParams(location.search);

// model: {id?, title, sub, plates: [{name, pieces, colours}], shapes: [{name, tall, across, count, position, index,
// runs, plates}], pieces: [[shape, plate]] in the order it is built, frames: [16 numbers row by row]}
// have: [{model, name}], the kits the visitor printed before, added together; cmp: what of the kit shown is in them
// (compare.js), only for a kit read from a file; view: which pieces the Compare tab shows ("all", "have", "print");
// any: other colours count; made: the address of the print file of what is left, once written (topup.js).
const state = { guide: null, meshes: [], frames: [], hover: -1, picked: -1, focus: null, tab: "plates", step: 1, faint: false,
  have: [], cmp: null, view: "all", any: false, made: null };
let renderer, scene, camera, controls, root, due = false;

function say(text) { $("wait").textContent = text; $("wait").hidden = !text; }
function cap(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }
function pieces(n) { return n === 1 ? "1 piece" : `${n} pieces`; }
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function draw() { if (!due && renderer) { due = true; requestAnimationFrame(() => { due = false; renderer.render(scene, camera); }); } }

async function start() {
  openers();
  let list = [];
  try { list = await (await fetch("models/index.json", { cache: "no-cache" })).json(); } catch { /* no list: the address alone */ }
  state.list = list;
  // The model by "#id" (claude.ai passes only a plain hash to the page) or "?m=id" (a plain host).
  const asked = (location.hash.slice(1) || query.get("m") || "").toLowerCase().replace(/[^a-z0-9-]/g, "");
  const id = asked || (list.length ? list[0].id : "");     // nothing asked: the first guide, the others linked under its title
  if (!id || (list.length && !list.some((m) => m.id === id))) return listing(list, asked);
  let guide, bin;
  try {
    const a = await fetch(`models/${id}/guide.json`, { cache: "no-cache" });
    if (!a.ok) throw new Error("missing");
    guide = await a.json();
    const data = guide.data || "guide.bin";      // a host that serves no binary files: the same bytes as base64 in a .txt
    const b = await fetch(`models/${id}/${data}`, { cache: "no-cache" });
    if (!b.ok) throw new Error("missing");
    bin = data.endsWith(".txt") ? Uint8Array.from(atob((await b.text()).trim()), (c) => c.charCodeAt(0)).buffer : await b.arrayBuffer();
  } catch { return listing(list, asked, "This model's guide could not be loaded. Check your connection and reload the page."); }
  if (guide.format !== 1 || bin.byteLength !== guide.bytes) return say("The page and this model's data do not match. Reload the page to get the newest of both.");
  try { show(fromGuide(guide, bin)); } catch (e) { console.error(e); say("This browser could not draw the model in 3D."); }
}

function fromGuide(guide, bin) {
  const shapes = guide.shapes.map((s) => {
    const q = new Int16Array(bin.slice(s.points[0], s.points[0] + 6 * s.points[1]));
    const [start, count, width] = s.faces;
    return { name: s.name, tall: s.tall, across: s.across, count: s.count, runs: s.runs,
      position: Float32Array.from(q, (x) => x * guide.step),
      index: width === 4 ? new Uint32Array(bin.slice(start, start + 4 * count)) : new Uint16Array(bin.slice(start, start + 2 * count)) };
  });
  return {
    id: guide.id, title: guide.title, plates: guide.plates, shapes,
    sub: `${pieces(guide.pieces.length)} on ${guide.plates.length} plates. Plate numbers and names are those of the print file ${guide.file}.`,
    pieces: guide.pieces.map((r) => [r[0], r[1]]),
    frames: guide.pieces.map((r) => [r[2], r[3], r[4], r[11], r[5], r[6], r[7], r[12], r[8], r[9], r[10], r[13], 0, 0, 0, 1]),
  };
}

function listing(list, asked, why) {
  say("");
  $("hint").hidden = true;
  const box = el("div", "listing");
  box.id = "listing";
  box.append(el("p", null, why || (asked ? `There is no guide named "${asked}" here.` : "Pick a model to see where its pieces go, or open the Christmas tree 3MF file.")));
  const ul = el("ul");
  for (const m of list) { const a = el("a", null, m.title); a.href = `#${m.id}`; const li = el("li"); li.append(a); ul.append(li); }
  box.append(ul);
  $("stage").append(box);
  $("title").textContent = "Assembly guides";
}

// ---- the 3D view, made once -------------------------------------------------------------------------------------
function setup() {
  renderer = new THREE.WebGLRenderer({ canvas: $("view"), antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  scene = new THREE.Scene();
  scene.background = new THREE.Color("#f4f2ee");
  camera = new THREE.PerspectiveCamera(32, 1, 1, 10000);
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(-0.5, 0.9, 1);
  camera.add(sun);
  scene.add(camera, new THREE.HemisphereLight(0xffffff, 0xb5ad9e, 1.5));
  root = new THREE.Group();       // the kit's up is z, the page's is y
  root.rotation.x = -Math.PI / 2;
  scene.add(root);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = false;
  controls.addEventListener("change", draw);
  new ResizeObserver(fit).observe($("stage"));
  wire();
  pointer();
}

function show(model) {
  if (!renderer) setup();
  for (const m of state.meshes) { root.remove(m); m.geometry.dispose(); m.dispose(); }
  Object.assign(state, { guide: model, meshes: [], hover: -1, picked: -1, focus: null, step: 1 });
  state.frames = model.frames.map((f) => new THREE.Matrix4().set(...f));
  $("listing")?.remove();
  $("hint").hidden = false;

  const of = model.shapes.map(() => []);
  model.pieces.forEach((r, k) => of[r[0]].push(k));
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 0.85, metalness: 0 });
  const box = new THREE.Box3(), one = new THREE.Box3();
  model.shapes.forEach((s, i) => {
    s.plates = [...new Set(of[i].map((k) => model.pieces[k][1]))].sort((a, b) => a - b);
    if (!of[i].length) return;
    const at = new THREE.BufferAttribute(s.position, 3);
    for (const [from, n, colour] of s.runs) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", at);
      g.setIndex(new THREE.BufferAttribute(s.index.subarray(from, from + n), 1));
      g.computeBoundingSphere();
      g.computeBoundingBox();
      const mesh = new THREE.InstancedMesh(g, material, of[i].length);
      mesh.userData = { pieces: of[i], base: new THREE.Color(colour) };
      mesh.frustumCulled = false;
      of[i].forEach((k, j) => { mesh.setMatrixAt(j, state.frames[k]); mesh.setColorAt(j, mesh.userData.base); box.union(one.copy(g.boundingBox).applyMatrix4(state.frames[k])); });
      mesh.computeBoundingSphere();     // once, with every piece in its place: the pick's first test
      root.add(mesh);
      state.meshes.push(mesh);
    }
  });

  // the whole model in view, turned about its middle
  const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
  const middle = new THREE.Vector3(mid.x, mid.z, -mid.y), tall = Math.max(size.z, size.x, size.y);
  controls.target.copy(middle);
  controls.minDistance = tall * 0.25;
  controls.maxDistance = tall * 6;
  camera.position.copy(middle).add(new THREE.Vector3(0.55, 0.28, 1).normalize().multiplyScalar(tall * 2.35));
  controls.update();
  fit();

  $("title").textContent = model.title;
  $("sub").textContent = model.sub;
  $("others")?.remove();
  const others = model.id ? (state.list || []).filter((m) => m.id !== model.id) : [];
  if (others.length) {     // several guides on one page: a way to the others (owner 2026-12-06, his 35 cm tree)
    const p = el("p", "others", "Other guides: ");
    p.id = "others";
    others.forEach((m, i) => { const a = el("a", null, m.title); a.href = `#${m.id}`; p.append(...(i ? [", ", a] : [a])); });
    $("sub").after(p);
  }
  document.title = `${model.title}: where each piece goes`;
  rows();
  weigh();
  $("step").max = model.pieces.length;
  const plate = model.id ? +query.get("plate") : 0, step = model.id ? +query.get("step") : 0;
  if (step >= 1 && step <= model.pieces.length) { state.step = step; tab("build"); }
  else { tab(state.tab === "build" || state.tab === "compare" ? state.tab : "plates"); if (plate >= 1 && plate <= model.plates.length) focus({ plate }); }
  say("");
  paint();
}

function fit() {
  const w = $("stage").clientWidth, h = $("stage").clientHeight;
  if (!w || !h || !renderer) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  draw();
}

// ---- opening a print file -----------------------------------------------------------------------------------------
const WHY = {
  notzip: "That file is not a 3D print project. Open the tree's .3mf file.",
  not3mf: "That file is not a 3D print project. Open the tree's .3mf file.",
  big: "That file is too large for this page.",
  browser: "This browser cannot open print files. Try a recent Chrome, Edge, Firefox or Safari.",
  noassemble: "This file does not say where its pieces go, so the page cannot show it put together. Open the Christmas tree 3MF file you downloaded from the tree's model page.",
};

async function open(file) {
  if (!file) return;
  $("load-note").textContent = "";
  if (!/\.3mf$/i.test(file.name)) { $("load-note").textContent = WHY.notzip; return; }
  say(`Reading ${file.name}…`);
  try {
    const model = await readKit(await file.arrayBuffer(), file.name);
    show(model);
    track("kit_file_open", { result: "ok", pieces: model.pieces.length, plates: model.plates.length });
    $("load-note").textContent = `Showing your file ${file.name}. It stayed on this device: nothing was uploaded.`;
  } catch (e) {
    console.error(e);
    say("");
    track("kit_file_open", { result: e instanceof KitError ? e.message : "unreadable" });
    $("load-note").textContent = e instanceof KitError ? WHY[e.message] : "This file could not be read. " + WHY.notzip;
  }
}

function openers() {
  $("file").addEventListener("change", (e) => { open(e.target.files[0]); e.target.value = ""; });
  $("file2").addEventListener("change", (e) => { openPrinted(e.target.files); e.target.value = ""; });
  $("file3").addEventListener("change", (e) => { makeLeft(e.target.files[0]); e.target.value = ""; });
  let depth = 0;
  const has = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  const second = () => state.tab === "compare" && !!state.guide && !state.guide.id;     // a drop on the Compare tab: the printed kit
  addEventListener("dragenter", (e) => {
    if (!has(e)) return;
    e.preventDefault();
    depth++;
    $("drop").firstElementChild.textContent = second() ? "Drop the 3MF file of the tree you already printed" : "Drop the .3mf file to open it";
    document.body.classList.add("dropping");
  });
  addEventListener("dragover", (e) => { if (has(e)) e.preventDefault(); });
  addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; document.body.classList.remove("dropping"); } });
  addEventListener("drop", (e) => {
    if (!has(e)) return;
    e.preventDefault();
    depth = 0;
    document.body.classList.remove("dropping");
    if (second()) openPrinted(e.dataTransfer.files); else open(e.dataTransfer.files[0]);
  });
}

// ---- a kit printed before, compared with the one shown ----------------------------------------------------------
// One or more files at once; each is added to those already open (owner 2026-12-09: a 1 foot and a 2 foot tree
// printed, a 3 foot one to build).
async function openPrinted(list) {
  const files = [...(list || [])];
  if (!files.length) return;
  if (files.some((f) => !/\.3mf$/i.test(f.name))) { $("cmp-note").textContent = WHY.notzip; return; }
  $("cmp-note").textContent = `Reading ${files.map((f) => f.name).join(", ")}…`;
  try {
    for (const file of files) state.have.push({ model: await readKit(await file.arrayBuffer(), file.name, true), name: file.name });
    Object.assign(state, { view: "all", focus: null, picked: -1 });
    afresh();
    track("kit_compare", { result: "ok", pieces: state.cmp.need, printed: state.cmp.have, files: state.have.length });
  } catch (e) {
    console.error(e);
    afresh();             // the files read before one that failed stay counted
    track("kit_compare", { result: e instanceof KitError ? e.message : "unreadable" });
    $("cmp-note").textContent = !(e instanceof KitError) ? "This file could not be read. " + WHY.notzip
      : e.message === "noassemble" ? "The page found no pieces in that file. Open the .3mf file of the tree you printed." : WHY[e.message];
  }
}

function afresh() {
  weigh();
  for (const b of document.querySelectorAll(".rows button")) b.setAttribute("aria-pressed", "false");
  steady();
  paint();
}

const printed = () => ({ shapes: state.have.flatMap((h) => h.model.shapes) });

// ---- the print file of what is left ------------------------------------------------------------------------------
// From the file the tree is printed from (the app's print_kit, its rows kept), which need not be the file shown: it
// must hold the same pieces. Written here, saved by the visitor; nothing is uploaded.
async function makeLeft(file) {
  if (!file || !state.cmp) return;
  unmake();
  const note = (t) => { $("make-note").textContent = t; };
  if (!/\.3mf$/i.test(file.name)) return note(WHY.notzip);
  note(`Reading ${file.name}…`);
  try {
    const buf = await file.arrayBuffer(), kit = await readKit(buf, file.name, true);
    if (compare(kit, state.guide, false).print || compare(state.guide, kit, false).print) {
      track("kit_topup", { result: "other_tree" });
      return note("That file holds other pieces than the tree shown. Open the file you print this tree from.");
    }
    const r = await topUp(buf, kit, compare(kit, printed(), state.any));
    if (!r) return note("Nothing is left to print: you have every piece of this tree.");
    const name = `${file.name.replace(/\.3mf$/i, "")} - left to print.3mf`, a = $("make-save");
    a.href = state.made = URL.createObjectURL(r.blob);
    a.download = name;
    a.textContent = `Save “${name}”`;
    a.hidden = false;
    const all = r.plates.length + r.skipped;
    note(`${pieces(r.pieces)} on ${r.plates.length} plates` + (r.skipped ? ` (${r.skipped} of the ${all} plates left out).` : ".") +
      " The rows and print settings are those of your file. Plates that lost pieces keep their layout, with gaps.");
    $("make-plates").replaceChildren(...r.plates.map((p) => el("li", null, p.name)));
    track("kit_topup", { result: "ok", pieces: r.pieces, plates: r.plates.length });
  } catch (e) {
    console.error(e);
    track("kit_topup", { result: e instanceof KitError ? e.message : "unreadable" });
    note(e instanceof KitError ? WHY[e.message] : "The page could not write that file. " + WHY.notzip);
  }
}

function unmake() {
  if (state.made) URL.revokeObjectURL(state.made);
  state.made = null;
  $("make-save").hidden = true;
  $("make-note").textContent = "";
  $("make-plates").replaceChildren();
}

const CMP_ASK = "Printed another tree before? Open its 3MF file. The page then shows which pieces of this tree you already have, and which are left to print.";
const CMP_FIRST = "This compares two 3MF files. First open the tree you want to build, with the button at the top of this panel. Then come back to this tab and open the tree you already printed.";
const KEY = { all: "Orange: still to print. In their own colours: the pieces you already have.", have: "Only the pieces you already have.", print: "Only the pieces still to print." };

// The Compare tab made anew: for another kit shown, a printed kit added or taken away, or the colour box ticked.
function weigh() {
  const g = state.guide, own = !!g && !g.id, h = state.have;
  const c = state.cmp = own && h.length ? compare(g, printed(), state.any) : null;
  unmake();
  $("cmp-files").replaceChildren(...(own ? h : []).map((f, i) => {
    const li = el("li"), x = el("button", null, "Remove");
    x.type = "button";
    x.setAttribute("aria-label", `Remove ${f.name}`);
    x.addEventListener("click", () => { state.have.splice(i, 1); afresh(); });
    li.append(el("span", null, `${f.name} · ${pieces(f.model.pieces.length)}`), x);
    return li;
  }));
  $("cmp-open").lastElementChild.textContent = h.length ? "Add another tree you printed" : "Open the tree you already printed";
  $("cmp-word").textContent = own ? CMP_ASK : CMP_FIRST;
  $("cmp-word").hidden = !!c;
  $("cmp-open").hidden = !own;
  $("cmp-out").hidden = !c;
  $("cmp-note").textContent = !c ? "" : (h.length > 1 ? `Your ${h.length} printed trees are added together.` : "") + " The files stayed on this device.";
  if (!c) return;
  view(state.view);
  $("cmp-any").hidden = !c.other && !state.any;
  $("any").checked = state.any;
  $("cmp-any").lastElementChild.textContent = state.any ? "Pieces you have in another colour are counted too" : `Also count the ${pieces(c.other)} you have in another colour`;
  $("cmp-plates").replaceChildren();
  $("cmp-shapes").replaceChildren();
  c.plates.forEach((p, i) => {
    if (!p.pieces) return;
    const li = row(String(p.print), `Plate ${i + 1}: ${g.plates[i].name}`, plateWord(p), { plate: i + 1 });
    li.classList.toggle("done", !p.print);
    $("cmp-plates").append(li);
  });
  g.shapes.forEach((s, i) => {
    if (!s.count) return;
    const li = row(String(c.shapes[i].print), cap(s.name), shapeWord(c.shapes[i]), { shape: i });
    li.classList.toggle("done", !c.shapes[i].print);
    $("cmp-shapes").append(li);
  });
  const spare = c.spare.reduce((t, s) => t + s[1], 0);
  $("cmp-spare").textContent = spare ? `Printed, but with no place in this tree: ${c.spare.map(([name, n]) => `${n} × ${name}`).join(", ")}.` : "";
}

function plateWord(p) {
  const g = state.guide;
  if (!p.print) return `Skip it: you have ${p.pieces === 1 ? "its piece" : `all ${p.pieces} pieces`}`;
  if (p.print === p.pieces) return `Print the whole plate: ${pieces(p.pieces)}`;
  return `Print ${p.print} of its ${p.pieces}. Leave out ${p.leave.map(([s, n]) => `${n} × ${g.shapes[s].name}`).join(", ")}`;
}

function shapeWord(s) {
  if (!s.have) return `The tree takes ${s.need}, none printed yet`;
  if (!s.print) return s.need === 1 ? "The tree takes 1, and you have it" : `The tree takes ${s.need}, and you have them all`;
  return `The tree takes ${s.need}, you have ${s.have}`;
}

function view(name) {
  state.view = name;
  for (const b of $("cmp-view").children) b.setAttribute("aria-pressed", String(b.dataset.view === name));
  $("cmp-key").textContent = KEY[name];
}

// ---- what is lit ----------------------------------------------------------------------------------------------
function shown(k) {
  if (state.tab === "compare") return !state.cmp || state.view === "all" || (state.view === "have") === !!state.cmp.owned[k];
  return state.tab !== "build" || k < state.step || state.faint;
}

function paint() {
  const g = state.guide, c = new THREE.Color();
  if (!g) return;
  const now = state.tab === "build" ? state.step - 1 : (state.hover >= 0 ? state.hover : state.picked);
  const like = now >= 0 ? g.pieces[now][0] : -1, cmp = state.tab === "compare" ? state.cmp : null;
  if (state.tab === "build" && state.picked >= state.step) state.picked = -1;       // the build went back past it
  const mine = state.tab === "build" ? state.picked : -1;       // blue: a piece clicked in the build; the step stays
  for (const mesh of state.meshes) {
    const { pieces: ks, base } = mesh.userData;
    ks.forEach((k, j) => {
      const row = g.pieces[k];
      mesh.setMatrixAt(j, shown(k) ? state.frames[k] : HIDDEN);
      if (k === mine) c.copy(PICK);
      else if (cmp) {       // orange: still to print; a row picked keeps its pieces and fades the others; darker: the one pointed at
        c.copy(state.view === "all" && !cmp.owned[k] ? LIT : base);
        if (state.focus && state.focus.plate !== row[1] && state.focus.shape !== row[0]) c.lerp(PAPER, 0.82);
        if (k === now) c.multiplyScalar(0.62);
      } else if (k === now) c.copy(LIT);
      else if (state.tab === "build") k < state.step ? c.copy(base) : c.copy(base).lerp(PAPER, 0.86);
      else if (state.focus) (state.focus.plate === row[1] || state.focus.shape === row[0]) ? c.copy(PALE) : c.copy(base).lerp(PAPER, 0.82);
      else if (row[0] === like) c.copy(PALE);
      else c.copy(base);
      mesh.setColorAt(j, c);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
  }
  card(mine >= 0 ? mine : now);
  draw();
}

function card(k) { fill($("card"), k, state.focus); }

function fill(box, k, focus) {
  const g = state.guide, cmp = state.tab === "compare" ? state.cmp : null;
  box.replaceChildren();
  box.classList.toggle("on", k >= 0);
  if (k < 0) {
    if (focus && focus.plate) {
      const p = g.plates[focus.plate - 1];
      box.append(el("h2", null, `Plate ${focus.plate} of ${g.plates.length}`), el("p", "where", p.name),
        el("p", null, cmp ? `${plateWord(cmp.plates[focus.plate - 1])}.` : `${pieces(p.pieces)}, printed in ${p.colours.join(" and ")}. They are the lit ones.`));
    } else if (focus) {
      const s = g.shapes[focus.shape];
      box.append(el("h2", null, cap(s.name)), el("p", "where", where(s)),
        el("p", null, cmp ? `${shapeWord(cmp.shapes[focus.shape])}.` : `The model takes ${s.count}. They are the lit ones.`));
    } else if (cmp) {
      const n = (test) => cmp.plates.filter((p) => p.pieces && test(p)).length;
      const whole = n((p) => p.print === p.pieces), part = n((p) => p.print && p.print < p.pieces), skip = n((p) => !p.print);
      const said = [whole && `${whole} to print whole`, part && `${part} to print in part`, skip && `${skip} to skip`].filter(Boolean).join(", ");
      box.append(el("h2", null, cmp.print ? `${pieces(cmp.print)} still to print` : "Nothing left to print"),
        el("p", "where", cmp.have ? `You already have ${cmp.have} of the ${cmp.need}.` : `None of the ${cmp.need} is in the tree you printed.`),
        el("p", null, `Plates: ${said}. The lists below say which.`));
    } else if (state.tab === "compare") box.append(el("h2", null, "Compare two trees"), el("p", null, "See which pieces of this tree you already printed for another one, and print only the rest."));
    else box.append(el("h2", null, "Point at a piece"), el("p", null, "Its name and the plate it prints on show here. Or pick a plate below to see where its pieces go."));
    return;
  }
  const row = g.pieces[k], s = g.shapes[row[0]];
  if (state.tab === "build") box.append(el("p", null, k === state.picked ? `Picked: it goes on at step ${k + 1}. Click it again to let it go.` : `Step ${k + 1} of ${g.pieces.length}`));
  box.append(el("h2", null, cap(s.name)), el("p", "where", `Plate ${row[1]} of ${g.plates.length}: ${g.plates[row[1] - 1].name}`),
    el("p", null, `Prints ${s.tall} mm tall, ${s.across} mm across. ` + (s.count > 1 ? `The model takes ${s.count} of these${s.plates.length > 1 ? ` (${where(s).toLowerCase()})` : ""}; they are alike, any one fits here.` : "The only one.")));
  if (cmp) {
    const c = cmp.shapes[row[0]];
    const count = c.need === 1 ? "." : c.have ? `: ${c.have} of the ${c.need} are printed.` : `: none of the ${c.need} is printed.`;
    box.append(el("p", "where", (cmp.owned[k] ? "You already have this one" : "Still to print") + count));
  }
}

// The card and the step's words change length from piece to piece. Each keeps the height of its longest text in
// this tab at this width, so the slider and the buttons under them never move (owner 2026-12-07: they jumped
// as the slider moved). Every text the box can show is laid out once in a hidden copy and the tallest kept.
function steady() {
  const g = state.guide;
  if (!g) return;
  const n = g.pieces.length, fills = [], at = (k, f) => (box) => fill(box, k, f);
  if (state.tab !== "build") {
    fills.push(at(-1, null));
    g.plates.forEach((_, i) => fills.push(at(-1, { plate: i + 1 })));
    g.shapes.forEach((s, i) => { if (s.count) fills.push(at(-1, { shape: i })); });
  }
  for (let k = 0; k < n; k++) fills.push(at(k, null));
  reserve($("card"), fills);
  reserve($("step-word"), [STEP_WORD, LAST_WORD].map((t) => (box) => { box.textContent = t; }));
}

function reserve(box, fills) {
  box.style.minHeight = "";
  const w = box.getBoundingClientRect().width;
  if (!w) return;                       // hidden (another tab): measured when its tab opens
  const probe = box.cloneNode(false);
  probe.removeAttribute("aria-live");
  Object.assign(probe.style, { position: "absolute", visibility: "hidden", left: "0", top: "0", width: `${w}px` });
  box.after(probe);
  let tall = 0;
  for (const f of fills) { f(probe); tall = Math.max(tall, probe.getBoundingClientRect().height); }
  probe.remove();
  box.style.minHeight = `${Math.ceil(tall)}px`;
}

function where(s) {
  const n = s.plates;
  return n.length === 1 ? `Plate ${n[0]}` : `Plates ${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

// ---- the lists ------------------------------------------------------------------------------------------------
function rows() {
  const g = state.guide;
  $("plate-rows").replaceChildren();
  $("shape-rows").replaceChildren();
  g.plates.forEach((p, i) => $("plate-rows").append(row(String(i + 1), p.name, `${pieces(p.pieces)} · ${p.colours.join(" and ")}`, { plate: i + 1 })));
  g.shapes.forEach((s, i) => { if (s.count) $("shape-rows").append(row(String(s.count), cap(s.name), `${where(s)} · ${s.tall} mm tall`, { shape: i })); });
}

function wire() {
  for (const b of $("tabs").children) b.addEventListener("click", () => { tab(b.dataset.tab); track("select_content", { content_type: "tab", content_id: b.dataset.tab }); });
  $("step").addEventListener("input", () => { state.step = +$("step").value; paint(); stepWord(); });
  $("back").addEventListener("click", () => step(-1));
  $("next").addEventListener("click", () => step(1));
  $("faint").addEventListener("change", () => { state.faint = $("faint").checked; paint(); });
  for (const b of $("cmp-view").children) b.addEventListener("click", () => { view(b.dataset.view); state.hover = state.picked = -1; paint(); track("select_content", { content_type: "compare_view", content_id: b.dataset.view }); });
  $("any").addEventListener("change", () => { state.any = $("any").checked; weigh(); focus(null); steady(); paint(); });
  let again = 0;                        // a new width wraps the texts anew
  addEventListener("resize", () => { cancelAnimationFrame(again); again = requestAnimationFrame(steady); });
  addEventListener("keydown", (e) => {
    if (state.tab !== "build" || e.target.matches("input[type=range]")) return;
    if (e.key === "ArrowRight") step(1);
    if (e.key === "ArrowLeft") step(-1);
  });
}

function row(n, name, more, what) {
  const li = el("li"), b = el("button");
  b.type = "button";
  b.setAttribute("aria-pressed", "false");
  b.append(el("span", "n", n), el("span", "name", name), el("span", "more", more));
  b.what = what;
  b.addEventListener("click", () => focus(same(state.focus, what) ? null : what));
  li.append(b);
  return li;
}

function same(a, b) { return !!a && !!b && a.plate === b.plate && a.shape === b.shape; }

function focus(what) {
  state.focus = what;
  state.picked = -1;
  if (what && state.tab === "build") return tab(what.plate ? "plates" : "shapes");
  for (const b of document.querySelectorAll(".rows button")) b.setAttribute("aria-pressed", String(same(what, b.what)));
  paint();
}

function tab(name) {
  state.tab = name;
  if (name === "build") { state.focus = null; state.picked = -1; state.hover = -1; }
  for (const b of $("tabs").children) b.setAttribute("aria-selected", String(b.dataset.tab === name));
  for (const t of document.querySelectorAll(".tab")) t.hidden = t.id !== name;
  for (const b of document.querySelectorAll(".rows button")) b.setAttribute("aria-pressed", String(same(state.focus, b.what)));
  $("step").value = state.step;
  steady();
  stepWord();
  paint();
}

function step(by) {
  state.step = Math.min(state.guide.pieces.length, Math.max(1, state.step + by));
  $("step").value = state.step;
  stepWord();
  paint();
}

const STEP_WORD = "One piece a step, from the stand up. The new piece is the orange one.", LAST_WORD = "That is the last piece.";

function stepWord() {
  const n = state.guide ? state.guide.pieces.length : 1;
  if (state.tab === "build" && state.step === n && state.guide && finished !== state.guide) {
    finished = state.guide;
    track("build_complete", { pieces: n });
  }
  $("step-word").textContent = state.step === n ? LAST_WORD : STEP_WORD;
  $("back").disabled = state.step === 1;
  $("next").disabled = state.step === n;
}

// ---- the pointer ----------------------------------------------------------------------------------------------
function pointer() {
  const view = $("view"), ray = new THREE.Raycaster(), at = new THREE.Vector2(), tip = $("tip");
  let down = null, moved = null, wait = false;

  function pick(e) {
    const r = view.getBoundingClientRect();
    at.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
    ray.setFromCamera(at, camera);
    for (const hit of ray.intersectObjects(state.meshes, false)) {
      const k = hit.object.userData.pieces[hit.instanceId];
      if (state.tab === "build" ? k < state.step : shown(k)) return k;
    }
    return -1;
  }

  function label(e, k) {
    if (k < 0 || e.pointerType !== "mouse") { tip.hidden = true; return; }
    const g = state.guide, row = g.pieces[k], s = g.shapes[row[0]], r = $("stage").getBoundingClientRect();
    tip.replaceChildren(el("b", null, cap(s.name)), el("span", null, `Plate ${row[1]}: ${g.plates[row[1] - 1].name}`));
    tip.hidden = false;
    const x = e.clientX - r.left + 16, y = e.clientY - r.top + 16;
    tip.style.left = `${Math.min(x, r.width - tip.offsetWidth - 8)}px`;
    tip.style.top = `${Math.min(y, r.height - tip.offsetHeight - 8)}px`;
  }

  view.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY }; tip.hidden = true; });
  view.addEventListener("pointermove", (e) => {
    if (e.buttons || e.pointerType !== "mouse" || state.tab === "build") { if (e.buttons) tip.hidden = true; return; }
    moved = e;
    if (wait) return;
    wait = true;
    requestAnimationFrame(() => {       // one pick a frame, of the last place the pointer was
      wait = false;
      const k = pick(moved);
      label(moved, k);
      if (k !== state.hover) { state.hover = k; paint(); }
    });
  });
  view.addEventListener("pointerleave", () => { tip.hidden = true; if (state.hover >= 0) { state.hover = -1; paint(); } });
  view.addEventListener("pointerup", (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;       // a drag turned the model
    const k = pick(e);       // in the build a click picks a piece and the step stays (owner 2026-12-15: it jumped back)
    state.picked = k === state.picked ? -1 : k;
    if (e.pointerType !== "mouse") state.hover = -1;
    paint();
  });
}

addEventListener("hashchange", () => location.reload());     // another guide picked: start again with it
start();
