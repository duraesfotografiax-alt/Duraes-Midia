(() => {
"use strict";
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const uid = () => { const b = crypto.getRandomValues(new Uint8Array(10)); return [...b].map(x => (x % 36).toString(36)).join(""); };

function toast(msg, ms = 2600){
  const t = $("#toast"); t.textContent = msg; t.classList.add("on");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("on"), ms);
}

/* ---------- Platform capabilities (optional) ---------- */
const cap = { db: null, assets: null, downloads: null, sample: null, aiImages: 0 };
const LS = {
  get(k, d){ try{ const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; }catch(e){ return d; } },
  set(k, v){ try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} }
};

/* ---------- State ---------- */
const FORMATS = [
  { id: "45", name: "4:5", w: 1080, h: 1350 },
  { id: "34", name: "3:4", w: 1080, h: 1440 },
  { id: "11", name: "1:1", w: 1080, h: 1080 },
];
const BUILTIN = [
  { id: "b2", name: "2 fotos", rows: [{ h: 1, cols: 1 }, { h: 1, cols: 1 }] },
  { id: "b3", name: "3 fotos", rows: [{ h: 1, cols: 1 }, { h: 1, cols: 1 }, { h: 1, cols: 1 }] },
  { id: "b21", name: "2 + 1", rows: [{ h: 1, cols: 2 }, { h: 1, cols: 1 }] },
  { id: "b12", name: "1 + 2", rows: [{ h: 1, cols: 1 }, { h: 1, cols: 2 }] },
  { id: "b1", name: "Inteira", rows: [{ h: 1, cols: 1 }] },
  { id: "b22", name: "4 fotos", rows: [{ h: 1, cols: 2 }, { h: 1, cols: 2 }] },
];
const st = {
  fmt: FORMATS[0], layoutId: "b2", gap: 0,
  photos: [], slots: [], sel: 0,
  logos: [], logoId: null, logoSize: 9, logoBottom: 4.5,
  customLayouts: [],
  cfg: { address: "", hours: "", bgAssetId: null, bgData: null, defaultLogoId: null },
};
const logoImgs = new Map();

function allLayouts(){ const a = BUILTIN.concat(st.customLayouts); return st.layTmp && !a.find(l => l.id === st.layTmp.id) ? a.concat(st.layTmp) : a; }
function curLayout(){ return allLayouts().find(l => l.id === st.layoutId) || BUILTIN[0]; }

function computeCells(layout, W, H, gap){
  const rows = layout.rows, tot = rows.reduce((s, r) => s + (+r.h || 1), 0);
  const availH = H - gap * (rows.length - 1);
  const out = []; let acc = 0;
  rows.forEach((r, ri) => {
    const y0 = Math.round(acc / tot * availH) + gap * ri;
    acc += (+r.h || 1);
    const y1 = Math.round(acc / tot * availH) + gap * ri;
    const n = Math.max(1, Math.min(4, +r.cols || 1));
    const availW = W - gap * (n - 1);
    for (let c = 0; c < n; c++){
      const x0 = Math.round(c / n * availW) + gap * c;
      const x1 = Math.round((c + 1) / n * availW) + gap * c;
      out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
  });
  return out;
}
function cells(){ return computeCells(curLayout(), st.fmt.w, st.fmt.h, st.gap); }
function syncSlots(){
  const n = cells().length;
  while (st.slots.length < n) st.slots.push({ photoId: null, zoom: 1, ox: 0, oy: 0 });
  if (st.slots.length > n) st.slots.length = n;
  if (st.sel >= n) st.sel = 0;
}

/* ---------- Photo loading ---------- */
const WORK = 1800;
function loadImage(src){
  return new Promise((res, rej) => { const i = new Image(); if (/^https?:/.test(src)) i.crossOrigin = "anonymous"; i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
/* sinal ruim: tenta de novo em vez de sumir com a imagem */
async function loadImageRetry(src, alive){
  const waits = [0, 1500, 4000, 10000, 25000, 60000];
  for (let k = 0; ; k++){
    if (waits[k]) await new Promise(r => setTimeout(r, waits[k]));
    if (alive && !alive()) throw new Error("trocou");
    try{ return await loadImage(src); }catch(e){ if (k >= waits.length - 1) throw e; }
  }
}
let heicLib = null;
async function heicToJpeg(file){
  if (!heicLib) heicLib = import("./heic-csp.js").catch(e => { heicLib = null; throw e; });
  return await (await heicLib).heicTo({ blob: file, type: "image/jpeg", quality: 0.92 });
}
const isHeic = f => /hei[cf]/i.test(f.type || "") || /\.(heic|heif)$/i.test(f.name || "");
async function decodeBlob(blob){
  const url = URL.createObjectURL(blob);
  try{ return await loadImage(url); }
  catch(e){ if (window.createImageBitmap) return await createImageBitmap(blob); throw e; }
  finally{ setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
async function decodeFile(file){
  try{ return await decodeBlob(file); }
  catch(e){
    if (!isHeic(file)) throw e;
    const out = await heicToJpeg(file);
    return await decodeBlob(out);
  }
}
async function fileToWork(file){
  const img = await decodeFile(file);
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const s = Math.min(1, WORK / Math.max(iw, ih));
  const c = document.createElement("canvas");
  c.width = Math.round(iw * s); c.height = Math.round(ih * s);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c;
}
function defaultAdj(){
  return { exposure: 0, brightness: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
    temperature: 0, tint: 0, vibrance: 0, saturation: 0, clarity: 0, curve: [[0, 0], [1, 1]] };
}
$("#camIn").addEventListener("change", e => { const f = [...e.target.files]; e.target.value = ""; if (f.length) addPhotos(f); });
$("#fileIn").addEventListener("change", e => { const f = [...e.target.files]; e.target.value = ""; addPhotos(f); });
async function addPhotos(files){
  const stt = $("#aiStatus");
  if (!files.length){ stt.textContent = "Nenhuma foto chegou. Se a galeria nem abriu, abra este link no Chrome ou Safari."; return; }
  stt.textContent = "Recebi " + files.length + " foto(s). Abrindo…";
  let bad = 0, badType = "";
  let seq = Date.now();
  for (const f of files){
    try{
      if (isHeic(f)) stt.textContent = "Convertendo foto do iPhone (HEIC)…";
      const [work, taken] = await Promise.all([fileToWork(f), photoDate(f)]);
      const tc = document.createElement("canvas");
      const ts = 240 / Math.max(work.width, work.height);
      tc.width = Math.round(work.width * ts); tc.height = Math.round(work.height * ts);
      tc.getContext("2d").drawImage(work, 0, 0, tc.width, tc.height);
      const ph = { id: uid(), name: f.name, work, thumb: tc.toDataURL("image/jpeg", .8), adj: defaultAdj(), proc: null, procKey: "", taken, seq: seq++ };
      st.photos.push(ph); sessSavePhoto(ph, Date.now());
    }catch(err){ bad++; badType = f.type || f.name.split(".").pop(); }
  }
  stt.textContent = bad ? (files.length - bad) + " foto(s) abertas, " + bad + " não abriram (tipo: " + badType + "). Tente exportar essas fotos como JPG." : files.length + " foto(s) carregadas.";
  sortPhotos();
  if (st.slots.every(s => !s.photoId)) autoFill();
  renderTray(); draw();
}

/* ---------- Sessão: fotos continuam ao sair e voltar ---------- */
const SESS_DIAS = 3;
let sessDB = null, sessReady = null;
function sessOpen(){
  if (sessDB) return Promise.resolve(sessDB);
  if (!sessReady) sessReady = new Promise(res => {
    const end = db => { sessReady = null; res(db); };
    try{
      const r = indexedDB.open("duraes-sessao", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("fotos", { keyPath: "id" });
      r.onsuccess = () => { sessDB = r.result; sessDB.onclose = () => { sessDB = null; }; end(sessDB); };
      r.onerror = r.onblocked = () => end(null);
    }catch(e){ end(null); }
  });
  return sessReady;
}
try{ if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); }catch(e){}
async function sessDo(mode, fn, fail){
  for (let k = 0; k < 2; k++){
    const db = await sessOpen(); if (!db) return fail;
    try{
      return await new Promise((res, rej) => {
        const tx = db.transaction("fotos", mode), r = fn(tx.objectStore("fotos"));
        tx.oncomplete = () => res(r.result); tx.onerror = tx.onabort = () => rej(tx.error || new Error("db"));
      });
    }catch(e){ try{ db.close(); }catch(_){} if (sessDB === db) sessDB = null; }
  }
  return fail;
}
// o Safari às vezes recusa guardar Blob; guarda os bytes e remonta ao ler
const blobBytes = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsArrayBuffer(b); });
async function sessPut(o){
  try{ if (o.blob){ const buf = await blobBytes(o.blob); o = Object.assign({}, o, { buf, mime: o.blob.type || "image/jpeg" }); delete o.blob; } }catch(e){}
  return sessDo("readwrite", s => s.put(o));
}
const sessDel = id => sessDo("readwrite", s => s.delete(id));
const sessAll = async () => ((await sessDo("readonly", s => s.getAll(), [])) || []).map(o => { if (o.buf){ o.blob = new Blob([o.buf], { type: o.mime }); delete o.buf; } return o; });
const canvasBlob = (c, q = .92) => new Promise(r => c.toBlob(r, "image/jpeg", q));
async function sessSavePhoto(p, order){
  const blob = await canvasBlob(p.work);
  if (blob){ await sessPut({ id: p.id, name: p.name, blob, thumb: p.thumb, order: p.seq || order, taken: p.taken || 0, cloud: !!p.cloud }); cloudUpload(p, blob); }
}
/* ---------- Fotos da montagem seguem a conta: aparecem em todos os aparelhos ---------- */
const syncDir = () => (typeof SB !== "undefined" && SB && st.igreja && st.me) ? st.igreja.id + "/" + st.me.id + "/sessao" : null;
const syncName = p => Math.round(p.seq || 0) + "_" + Math.round(p.taken || 0) + "_" + p.id + ".jpg";
const makeThumb = c => { const tc = document.createElement("canvas"), ts = 240 / Math.max(c.width, c.height); tc.width = Math.round(c.width * ts); tc.height = Math.round(c.height * ts); tc.getContext("2d").drawImage(c, 0, 0, tc.width, tc.height); return tc.toDataURL("image/jpeg", .8); };
let lastSyncFail = "", lastSyncFailT = 0;
function syncFail(m){
  m = String(m || "erro"); console.warn("sync fotos:", m);
  if (m === lastSyncFail && Date.now() - lastSyncFailT < 120000) return;
  lastSyncFail = m; lastSyncFailT = Date.now(); toast("Sincronizar fotos: " + m, 6000);
}
async function cloudUpload(p, blob){
  const dir = syncDir(); if (!dir || p.upBusy) return;
  p.upBusy = true;
  try{
    blob = blob || await canvasBlob(p.work); if (!blob) return;
    const path = dir + "/" + syncName(p);
    if (p.cloud) await SB.storage.from(PB).remove([path]);
    const r = await SB.storage.from(PB).upload(path, blob, { contentType: "image/jpeg" });
    if (!r.error || /exist|duplicate/i.test(String(r.error.message || ""))){ p.cloud = true; const row = (await sessAll()).find(x => x.id === p.id); if (row){ row.cloud = true; sessPut(row); } }
    else syncFail("a foto não subiu (" + (r.error.message || r.error) + ")");
  }catch(e){ syncFail("a foto não subiu (" + (e && e.message || e) + ")"); }
  finally{ p.upBusy = false; }
}
async function cloudClear(){
  const dir = syncDir(); if (!dir) return;
  try{ const r = await SB.storage.from(PB).list(dir, { limit: 500 }); if (!r.error && r.data && r.data.length) await SB.storage.from(PB).remove(r.data.map(f => dir + "/" + f.name)); }catch(e){}
}
let syncBusy = false, syncGen = 0;
async function syncFotos(){
  const dir = syncDir(); if (!dir || syncBusy || sessRestoring) return;
  syncBusy = true;
  const gen = syncGen, had = new Set(st.photos.filter(p => p.cloud && !p.upBusy).map(p => p.id));
  try{
    const r = await SB.storage.from(PB).list(dir, { limit: 300 });
    if (r.error || !r.data){ if (r.error) syncFail("não consegui ver as fotos da conta (" + (r.error.message || r.error) + ")"); return; }
    if (gen !== syncGen) return;
    const remote = new Map(), now = Date.now(), old = [];
    for (const f of r.data){
      const m = /^(\d+)_(\d+)_([a-z0-9]+)\.jpg$/.exec(f.name); if (!m) continue;
      if (f.created_at && now - Date.parse(f.created_at) > SESS_DIAS * 864e5){ old.push(dir + "/" + f.name); continue; }
      remote.set(m[3], { name: f.name, seq: +m[1], taken: +m[2] });
    }
    if (old.length) SB.storage.from(PB).remove(old);
    let changed = false;
    // saiu em outro aparelho: tira daqui também
    for (const p of [...st.photos]){
      if (had.has(p.id) && !remote.has(p.id) && !p.upBusy){
        st.photos = st.photos.filter(q => q !== p); sessDel(p.id);
        st.slots.forEach(sl => { if (sl.photoId === p.id){ sl.photoId = null; sl.zoom = 1; sl.ox = 0; sl.oy = 0; } });
        changed = true;
      } else if (remote.has(p.id) && !p.cloud){ p.cloud = true; }
    }
    // chegou de outro aparelho: baixa
    let novas = 0;
    for (const [id, f] of remote){
      if (st.photos.find(p => p.id === id)) continue;
      try{
        const d = await SB.storage.from(PB).download(dir + "/" + f.name); if (d.error) continue;
        const img = await decodeBlob(d.data);
        if (gen !== syncGen) return;
        const c = document.createElement("canvas"); c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
        c.getContext("2d").drawImage(img, 0, 0);
        const ph = { id, name: "foto", work: c, thumb: makeThumb(c), adj: defaultAdj(), proc: null, procKey: "", taken: f.taken, seq: f.seq, cloud: true };
        st.photos.push(ph); novas++; changed = true;
        const blob = await canvasBlob(c); if (blob) sessPut({ id, name: "foto", blob, thumb: ph.thumb, order: f.seq, taken: f.taken, cloud: true });
      }catch(e){}
    }
    // fotos daqui que ainda não subiram
    for (const p of st.photos) if (!p.cloud && !p.upBusy) await cloudUpload(p);
    if (changed){
      sortPhotos();
      if (st.slots.every(sl => !sl.photoId) && st.photos.length) autoFill();
      renderTray(); draw(); saveSession();
      if (novas) toast(novas + " foto(s) chegaram de outro aparelho", 2600);
    }
  }catch(e){}
  finally{ syncBusy = false; }
}
setInterval(() => { if (!document.hidden) syncFotos(); }, 20000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) syncFotos(); });
let sessTimer = 0, sessRestoring = true;
function saveSession(){
  if (sessRestoring) return;
  clearTimeout(sessTimer); sessPend = true;
  sessTimer = setTimeout(writeSession, 400);
}
let sessPend = false;
function flushSession(){ if (sessPend && !sessRestoring){ clearTimeout(sessTimer); writeSession(); } }
document.addEventListener("visibilitychange", () => { if (document.hidden) flushSession(); });
window.addEventListener("pagehide", flushSession);
function writeSession(){
  sessPend = false;
  {
    const adj = {}; st.photos.forEach(p => { adj[p.id] = p.adj; });
    LS.set("sessao", { t: Date.now(), fmtId: st.fmt.id, fmtH: st.fmt.h, layoutId: st.layoutId, gap: st.gap, sel: st.sel,
      logoId: st.logoId, logoSize: st.logoSize, logoBottom: st.logoBottom, logoTopId: st.logoTopId, logoTopSize: st.logoTopSize, logoTopY: st.logoTopY,
      slots: st.slots.map(s => ({ photoId: s.photoId, zoom: s.zoom, ox: s.ox, oy: s.oy })), tx: st.tx, adj, order: st.photos.map(p => p.id),
      arte: art.img ? { flat: !!art.flat, zoom: art.zoom, ox: art.ox, oy: art.oy, foff: art.els ? art.els.map((e, i) => e.on ? -1 : i).filter(i => i >= 0) : art.foff } : null });
  }
}
async function sessSaveArt(){
  if (!art.img){ sessDel("__arte__"); return; }
  const blob = await canvasBlob(art.img);
  if (blob) sessPut({ id: "__arte__", name: "arte", blob, order: -1 });
  saveSession();
}
async function clearSession(){
  syncGen++; cloudClear();
  for (const p of st.photos) sessDel(p.id);
  st.photos = []; st.slots.forEach(s => { s.photoId = null; s.zoom = 1; s.ox = 0; s.oy = 0; }); st.sel = 0;
  renderTray(); draw(); syncAdjUI(); saveSession();
  $("#aiStatus").textContent = "";
  toast("Fotos removidas do app. As da galeria continuam no celular.", 3400);
}
async function restoreSession(){
  try{
    const ss = LS.get("sessao", null);
    const rows = (await sessAll()).filter(r => !/^__fila__/.test(r.id));
    const ig = rows.find(r => r.id === "__igreja__");
    if (ig){
      if (ig.dia === dayKey(Date.now())){ try{ art.bg = await decodeBlob(ig.blob); art.bgToday = true; art.bgSrc = null; renderLayers(); }catch(e){} }
      else sessDel(ig.id);
      rows.splice(rows.indexOf(ig), 1);
    }
    if (!rows.length) return;
    if (!ss || Date.now() - (ss.t || 0) > SESS_DIAS * 864e5){
      rows.forEach(r => sessDel(r.id)); LS.set("sessao", null); return;
    }
    const order = ss.order || [];
    const fotos = rows.filter(r => r.id !== "__arte__").sort((a, b) => {
      const ia = order.indexOf(a.id), ib = order.indexOf(b.id);
      return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib) || (a.order || 0) - (b.order || 0);
    });
    if (fotos.length) $("#aiStatus").textContent = "Recuperando " + fotos.length + " foto(s) da última edição…";
    for (const r of fotos){
      try{
        const img = await decodeBlob(r.blob);
        const c = document.createElement("canvas"); c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
        c.getContext("2d").drawImage(img, 0, 0);
        st.photos.push({ id: r.id, name: r.name, taken: r.taken || 0, seq: r.order || 0, work: c, thumb: r.thumb, adj: Object.assign(defaultAdj(), (ss.adj || {})[r.id] || {}), proc: null, procKey: "", cloud: !!r.cloud });
      }catch(e){ sessDel(r.id); }
    }
    st.fmt = FORMATS.find(f => f.id === ss.fmtId) || (ss.fmtId === "mold" && ss.fmtH ? { id: "mold", name: "Moldura", w: 1080, h: ss.fmtH } : st.fmt);
    st._wantLayout = ss.layoutId;
    if (allLayouts().find(l => l.id === ss.layoutId)){ st.layoutId = ss.layoutId; st._wantLayout = null; }
    st.gap = ss.gap || 0; $("#gap").value = st.gap; $("#gapV").textContent = st.gap;
    if (ss.logoId !== undefined){ st.logoId = ss.logoId; st.logoSize = ss.logoSize || st.logoSize; st.logoBottom = ss.logoBottom == null ? st.logoBottom : ss.logoBottom; st.logoTopId = ss.logoTopId || null; st.logoTopSize = ss.logoTopSize || st.logoTopSize; st.logoTopY = ss.logoTopY == null ? st.logoTopY : ss.logoTopY; st._logoTouched = true; }
    if (ss.tx) st.tx = Object.assign(st.tx, ss.tx);
    st.slots = (ss.slots || []).map(s => Object.assign({ zoom: 1, ox: 0, oy: 0 }, s, { photoId: st.photos.find(p => p.id === s.photoId) ? s.photoId : null }));
    st.sel = ss.sel || 0;
    const ar = rows.find(r => r.id === "__arte__");
    if (ar){
      try{
        const img = await decodeBlob(ar.blob);
        const c = document.createElement("canvas"); c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
        c.getContext("2d").drawImage(img, 0, 0); art.img = c;
        if (ss.arte) Object.assign(art, ss.arte);
      }catch(e){}
    }
    syncFront(); sortPhotos(); renderFormats(); renderLayoutChips(); renderTray(); syncTxUI(); draw(); drawArt(); syncAdjUI();
    if (fotos.length) $("#aiStatus").textContent = fotos.length + " foto(s) da última edição recuperadas. Para começar do zero, toque em Limpar fotos.";
  }catch(e){ console.warn("sessão", e); }
  finally{ sessRestoring = false; renderHome(); if (st.logos.length) setLogos(st.logos); drawArt(); }
}

/* ---------- Hora em que a foto foi tirada (só dados confiáveis) ---------- */
function parseTiff(buf, t){
  const le = buf.getUint16(t) === 0x4949;
  const u16 = p => buf.getUint16(t + p, le), u32 = p => buf.getUint32(t + p, le);
  const readIfd = (p, want) => {
    const n = u16(p), out = {};
    for (let i = 0; i < n && i < 400; i++){
      const e = p + 2 + i * 12, tag = u16(e);
      if (!want.includes(tag)) continue;
      if (tag === 0x8769){ out[tag] = u32(e + 8); continue; }
      const c = u32(e + 4), off = c > 4 ? u32(e + 8) : e + 8; let s = "";
      for (let k = 0; k < Math.min(c, 32) - 1; k++) s += String.fromCharCode(buf.getUint8(t + off + k));
      out[tag] = s;
    }
    return out;
  };
  const ifd0 = readIfd(u32(4), [0x8769, 0x0132]);
  let s = null;
  if (ifd0[0x8769]){ const ex = readIfd(ifd0[0x8769], [0x9003, 0x9004]); s = ex[0x9003] || ex[0x9004] || null; }
  s = s || ifd0[0x0132];
  const m = s && /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s);
  return m && +m[1] > 1990 ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : 0;
}
async function photoDate(file){
  try{
    const ab = await file.slice(0, 524288).arrayBuffer(), u8 = new Uint8Array(ab), buf = new DataView(ab);
    for (let i = 0; i + 14 < u8.length; i++){
      if (u8[i] === 0x45 && u8[i + 1] === 0x78 && u8[i + 2] === 0x69 && u8[i + 3] === 0x66 && u8[i + 4] === 0 && u8[i + 5] === 0){
        const t = i + 6, a = u8[t], b = u8[t + 1];
        if ((a === 0x49 && b === 0x49) || (a === 0x4D && b === 0x4D)){
          try{ const ms = parseTiff(buf, t); if (ms) return ms; }catch(e){}
        }
      }
    }
  }catch(e){}
  const n = /(20\d{2})[-_]?(\d{2})[-_]?(\d{2})[ _-](\d{2})[-_.]?(\d{2})[-_.]?(\d{2})/.exec(file.name || "");
  if (n && +n[2] >= 1 && +n[2] <= 12 && +n[4] < 24) return new Date(+n[1], +n[2] - 1, +n[3], +n[4], +n[5], +n[6]).getTime();
  return 0;
}
st.photoOrder = LS.get("photoOrder3", "auto");
const byName = (a, b) => String(a.name || "").localeCompare(String(b.name || ""), "pt-BR", { numeric: true, sensitivity: "base" });
const bySeq = (a, b) => (a.seq || 0) - (b.seq || 0);
const byTime = (a, b) => (a.taken && b.taken) ? (a.taken - b.taken) || byName(a, b) : a.taken ? -1 : b.taken ? 1 : byName(a, b);
function orderMode(){
  if (st.photoOrder !== "auto") return st.photoOrder;
  const withTime = st.photos.filter(p => p.taken).length;
  return withTime && withTime >= st.photos.length * .6 ? "hora" : "nome";
}
function sortPhotos(){
  const m = orderMode();
  st.photos.sort(m === "hora" ? byTime : m === "sel" ? bySeq : byName);
}
function renderOrderChips(){
  const box = $("#orderChips"); if (!box) return;
  box.hidden = st.photos.length < 2;
  box.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.o === st.photoOrder));
  const info = $("#orderInfo"), n = st.photos.length, w = st.photos.filter(p => p.taken).length, m = orderMode();
  info.hidden = n < 2;
  if (m === "hora") info.textContent = "📷 " + w + " de " + n + " fotos com a hora da câmera. Em ordem do início ao fim da reunião.";
  else if (!w) info.textContent = "⚠️ Estas fotos não têm a hora da câmera (o WhatsApp apaga). Estão pelo nome do arquivo, que pode não seguir a ordem da reunião.";
  else info.textContent = "Só " + w + " de " + n + " fotos têm a hora da câmera.";
  info.className = "ordinfo" + (m === "hora" ? " ok" : !w ? " warn" : "");
}
function setPhotoOrder(o){ st.photoOrder = o; LS.set("photoOrder3", o); sortPhotos(); renderTray(); saveSession(); }
const fmtT = ms => { const d = new Date(ms); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
const shortName = n => { const b = String(n || "").replace(/\.[^.]+$/, ""); return b.length > 10 ? "…" + b.slice(-8) : b; };
$$("#orderChips button").forEach(b => b.addEventListener("click", () => setPhotoOrder(b.dataset.o)));

/* ---------- Image processing (Lightroom-like) ---------- */
function curveLUT(pts){
  const p = pts.slice().sort((a, b) => a[0] - b[0]);
  const n = p.length, lut = new Float32Array(256);
  if (n < 2){ for (let i = 0; i < 256; i++) lut[i] = i / 255; return lut; }
  const xs = p.map(q => q[0]), ys = p.map(q => q[1]);
  const d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++){ const dx = xs[i + 1] - xs[i] || 1e-6; d.push((ys[i + 1] - ys[i]) / dx); }
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++){
    if (d[i] === 0){ m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9){ const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  for (let k = 0; k < 256; k++){
    const x = k / 255;
    if (x <= xs[0]){ lut[k] = ys[0]; continue; }
    if (x >= xs[n - 1]){ lut[k] = ys[n - 1]; continue; }
    let i = 0; while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    lut[k] = clamp((2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1]);
  }
  return lut;
}
/* Motor de tons no estilo Lightroom: trabalha em luz linear, move só a luminosidade
   (a cor se mantém) e usa um mapa de brilho local suave para realces e sombras. */
const S2L = new Float32Array(256);
for (let i = 0; i < 256; i++){ const c = i / 255; S2L[i] = c <= .04045 ? c / 12.92 : Math.pow((c + .055) / 1.055, 2.4); }
const LN = 8192;
const L2S = new Uint8ClampedArray(LN + 1);
for (let i = 0; i <= LN; i++){ const x = i / LN; L2S[i] = Math.round(255 * (x <= .0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - .055)); }
const ENC = new Float32Array(LN + 1), DEC = new Float32Array(LN + 1);
for (let i = 0; i <= LN; i++){ const x = i / LN; ENC[i] = Math.pow(x, 1 / 2.2); DEC[i] = Math.pow(x, 2.2); }
const enc = y => ENC[(y >= 1 ? LN : y <= 0 ? 0 : (y * LN + .5) | 0)];
const dec = v => DEC[(v >= 1 ? LN : v <= 0 ? 0 : (v * LN + .5) | 0)];
const sstep = (a, b, x) => { const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a); return t * t * (3 - 2 * t); };
function boxBlurF(src, w, h, r){
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h), n = 2 * r + 1;
  for (let y = 0; y < h; y++){
    let acc = 0; const o = y * w;
    for (let k = -r; k <= r; k++) acc += src[o + Math.min(w - 1, Math.max(0, k))];
    for (let x = 0; x < w; x++){
      tmp[o + x] = acc / n;
      acc += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++){
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += tmp[Math.min(h - 1, Math.max(0, k)) * w + x];
    for (let y = 0; y < h; y++){
      out[y * w + x] = acc / n;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}
/* mapa de brilho local (luz linear, bem borrado), calculado uma vez por foto */
function lumaMap(photo){
  const src = photo.work;
  if (photo.lmap && photo.lmapSrc === src) return photo.lmap;
  const s = Math.min(1, 200 / Math.max(src.width, src.height));
  const w = Math.max(2, Math.round(src.width * s)), h = Math.max(2, Math.round(src.height * s));
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true }); ctx.drawImage(src, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data, y = new Float32Array(w * h);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) y[j] = .2126 * S2L[d[i]] + .7152 * S2L[d[i + 1]] + .0722 * S2L[d[i + 2]];
  const r = Math.max(2, Math.round(Math.max(w, h) * .045));
  let m = boxBlurF(y, w, h, r); m = boxBlurF(m, w, h, r);
  photo.lmap = { w, h, d: m }; photo.lmapSrc = src;
  return photo.lmap;
}
function isNeutral(a){
  const d = defaultAdj();
  for (const k in d){ if (k === "curve") continue; if ((a[k] || 0) !== d[k]) return false; }
  return a.curve.length === 2 && a.curve[0][0] === 0 && a.curve[0][1] === 0 && a.curve[1][0] === 1 && a.curve[1][1] === 1;
}
/* ao arrastar um controle, mostra uma prévia menor (rápida) e refaz em tamanho cheio logo depois */
let adjQuick = false, adjTimer = 0;
function drawQuick(){ adjQuick = true; clearTimeout(adjTimer); adjTimer = setTimeout(() => { adjQuick = false; draw(); }, 240); draw(); }
function smallOf(photo){
  if (photo.small && photo.smallSrc === photo.work) return photo.small;
  const w = photo.work, s = 800 / Math.max(w.width, w.height), c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w.width * s)); c.height = Math.max(1, Math.round(w.height * s));
  c.getContext("2d").drawImage(w, 0, 0, c.width, c.height);
  photo.small = c; photo.smallSrc = w; return c;
}
function processed(photo){
  const quick = adjQuick && Math.max(photo.work.width, photo.work.height) > 900;
  const key = JSON.stringify(photo.adj) + (quick ? "q" : "");
  if (photo.procKey === key && photo.proc) return photo.proc;
  if (isNeutral(photo.adj)){ photo.proc = photo.work; photo.procKey = key; return photo.work; }
  const a = photo.adj, src = quick ? smallOf(photo) : photo.work, c = document.createElement("canvas");
  c.width = src.width; c.height = src.height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(src, 0, 0);
  const im = ctx.getImageData(0, 0, c.width, c.height), d = im.data, W = c.width, H = c.height;
  const cl = curveLUT(a.curve), cl8 = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) cl8[i] = Math.round(cl[i] * 255);
  const t = (a.temperature || 0) / 100, ti = (a.tint || 0) / 100;
  const ev = Math.pow(2, a.exposure || 0);
  const gr = ev * (1 + t * .16 + ti * .04), gg = ev * (1 - ti * .12), gb = ev * (1 - t * .16 + ti * .04);
  const gl = .2126 * gr + .7152 * gg + .0722 * gb;       // ganho médio, para o mapa local
  const sh = (a.shadows || 0) / 100, hi = (a.highlights || 0) / 100, wh = (a.whites || 0) / 100, bl = (a.blacks || 0) / 100;
  const con = (a.contrast || 0) / 100, bri = (a.brightness || 0) / 100, cla = (a.clarity || 0) / 100;
  const sat = (a.saturation || 0) / 100, vib = (a.vibrance || 0) / 100, doSat = sat !== 0 || vib !== 0;
  const toneOn = sh || hi || wh || bl || con || bri || cla;
  const aC = con > 0 ? 1 + con * 1.6 : 1 / (1 + (-con) * 1.1);
  const gam = 1 - bri * .45;
  const lm = toneOn ? lumaMap(photo) : null;
  const mw = lm ? lm.w : 0, mh = lm ? lm.h : 0, md = lm ? lm.d : null;
  const fx = lm ? (mw - 1) / Math.max(1, W - 1) : 0, fy = lm ? (mh - 1) / Math.max(1, H - 1) : 0;
  for (let y = 0; y < H; y++){
    let y0 = 0, y1 = 0, ty = 0;
    if (lm){ const gy = y * fy; y0 = gy | 0; y1 = Math.min(mh - 1, y0 + 1); ty = gy - y0; }
    for (let x = 0; x < W; x++){
      const i = (y * W + x) * 4;
      let r = S2L[d[i]] * gr, g = S2L[d[i + 1]] * gg, b = S2L[d[i + 2]] * gb;
      if (toneOn){
        const Y = .2126 * r + .7152 * g + .0722 * b;
        if (Y > 1e-7){
          let ml = 0;
          { const gx = x * fx, x0 = gx | 0, x1 = Math.min(mw - 1, x0 + 1), tx = gx - x0;
            const top = md[y0 * mw + x0] * (1 - tx) + md[y0 * mw + x1] * tx, bot = md[y1 * mw + x0] * (1 - tx) + md[y1 * mw + x1] * tx;
            ml = (top * (1 - ty) + bot * ty) * gl; }
          const lpP = enc(Y), lpL = enc(ml);
          let stops = 0;
          if (sh) stops += sh * 1.7 * (1 - sstep(.05, .62, lpL)) * (.55 + .45 * (1 - sstep(.1, .7, lpP)));
          if (hi) stops += hi * 1.25 * (.6 * sstep(.38, 1, lpL) + .4 * sstep(.5, 1, lpP));
          let Y2 = stops ? Y * Math.pow(2, stops) : Y;
          let lp = enc(Y2);
          if (bl) lp += bl * .13 * (1 - sstep(0, .32, lp));
          if (wh) lp += wh * .13 * sstep(.55, 1, lp);
          if (cla) lp += cla * .55 * (lp - lpL) * 4 * lp * (1 - lp);
          lp = lp < 0 ? 0 : lp > 1 ? 1 : lp;
          if (con){ const p1 = Math.pow(lp, aC), p2 = Math.pow(1 - lp, aC); lp = p1 + p2 > 0 ? p1 / (p1 + p2) : lp; }
          if (bri) lp = Math.pow(lp, gam);
          const Y3 = dec(lp), k = Y3 / Y2;
          r *= k * (Y2 / Y); g *= k * (Y2 / Y); b *= k * (Y2 / Y);
          // sem estourar a cor: se passou de 1, puxa para o cinza da mesma luz
          const mx = Math.max(r, g, b);
          if (mx > 1 && Y3 < .9995){ const f = (1 - Y3) / (mx - Y3); r = Y3 + (r - Y3) * f; g = Y3 + (g - Y3) * f; b = Y3 + (b - Y3) * f; }
        }
      }
      let R = cl8[L2S[(r >= 1 ? LN : r <= 0 ? 0 : (r * LN + .5) | 0)]], G = cl8[L2S[(g >= 1 ? LN : g <= 0 ? 0 : (g * LN + .5) | 0)]], B = cl8[L2S[(b >= 1 ? LN : b <= 0 ? 0 : (b * LN + .5) | 0)]];
      if (doSat){
        const l = .299 * R + .587 * G + .114 * B, mx = Math.max(R, G, B), mn = Math.min(R, G, B);
        const f = 1 + sat + vib * (1 - (mx - mn) / 255);
        R = l + (R - l) * f; G = l + (G - l) * f; B = l + (B - l) * f;
      }
      d[i] = R; d[i + 1] = G; d[i + 2] = B;
    }
  }
  ctx.putImageData(im, 0, 0);
  photo.proc = c; photo.procKey = key;
  return c;
}
function autoAdjust(photo){
  const w = photo.work, s = Math.min(1, 300 / Math.max(w.width, w.height));
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w.width * s)); c.height = Math.max(1, Math.round(w.height * s));
  const ctx = c.getContext("2d", { willReadFrequently: true }); ctx.drawImage(w, 0, 0, c.width, c.height);
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  const hist = new Uint32Array(256); let sum = 0, n = 0, rs = 0, bs = 0;
  for (let i = 0; i < d.length; i += 4){
    const l = Math.round(.299 * d[i] + .587 * d[i + 1] + .114 * d[i + 2]);
    hist[l]++; sum += l; n++; rs += d[i]; bs += d[i + 2];
  }
  const pct = p => { let acc = 0; const target = n * p; for (let i = 0; i < 256; i++){ acc += hist[i]; if (acc >= target) return i / 255; } return 1; };
  const mean = sum / n / 255, p2 = pct(.02), p98 = pct(.98);
  const a = defaultAdj();
  a.exposure = Math.round(clamp(Math.log2(.47 / Math.max(mean, .05)) * .65, -1.5, 1.5) * 20) / 20;
  a.whites = Math.round(clamp((.96 - p98) * 160, 0, 50));
  a.blacks = Math.round(clamp(-(p2 - .03) * 250, -50, 0));
  a.highlights = p98 > .97 ? -25 : 0;
  a.shadows = mean < .4 ? 20 : 8;
  a.contrast = 8; a.vibrance = 18;
  const warm = (rs - bs) / n / 255;
  a.temperature = Math.round(clamp(-warm * 120, -25, 25));
  a.curve = photo.adj.curve;
  photo.adj = a;
}

/* ---------- Drawing ---------- */
function drawCover(ctx, img, cell, slot){
  const iw = img.width, ih = img.height;
  const sc = Math.max(cell.w / iw, cell.h / ih) * slot.zoom;
  const dw = iw * sc, dh = ih * sc;
  const x = cell.x - (dw - cell.w) * (slot.ox + 1) / 2;
  const y = cell.y - (dh - cell.h) * (slot.oy + 1) / 2;
  ctx.save(); ctx.beginPath(); ctx.rect(cell.x, cell.y, cell.w, cell.h); ctx.clip();
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, x, y, dw, dh); ctx.restore();
  return { dw, dh };
}
function render(ctx, preview){
  const W = st.fmt.w, H = st.fmt.h, cs = cells();
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, W, H);
  cs.forEach((cell, i) => {
    const slot = st.slots[i], ph = slot && st.photos.find(p => p.id === slot.photoId);
    if (ph) drawCover(ctx, processed(ph), cell, slot);
    else if (preview){
      ctx.fillStyle = i % 2 ? "#d8d8d6" : "#e4e4e2"; ctx.fillRect(cell.x, cell.y, cell.w, cell.h);
      ctx.fillStyle = "#8a8a8e"; ctx.font = "600 44px Archivo, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(String(i + 1), cell.x + cell.w / 2, cell.y + cell.h / 2);
    }
  });
  const logo = st.logoId && logoImgs.get(st.logoId);
  if (logo && (logo.naturalWidth || logo.width)){
    const lw = W * st.logoSize / 100, lh = lw * (logo.naturalHeight || logo.height) / (logo.naturalWidth || logo.width);
    ctx.drawImage(logo, (W - lw) / 2, H - H * st.logoBottom / 100 - lh, lw, lh);
  }
  drawTopLogo(ctx, W, H);
  drawText(ctx, W, H, st.tx);
  if (preview) drawMontMask(ctx);
  if (preview && cs[st.sel] && cs.length > 1){
    const c = cs[st.sel]; ctx.strokeStyle = "#2b7cff"; ctx.lineWidth = 8;
    ctx.strokeRect(c.x + 4, c.y + 4, c.w - 8, c.h - 8);
  }
}
let rafId = 0;
function draw(){
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(() => {
    syncSlots(); usaPadrao();
    const cv = $("#pv");
    if (cv.width !== st.fmt.w || cv.height !== st.fmt.h){ cv.width = st.fmt.w; cv.height = st.fmt.h; }
    render(cv.getContext("2d"), true);
    renderTrayMarks(); syncFrameControls();
    saveSession();
  });
}

/* ---------- Tray ---------- */
function renderTray(){
  const tray = $("#tray"); tray.innerHTML = "";
  $("#trayEmpty").hidden = st.photos.length > 0;
  $("#clearPhotos").hidden = !st.photos.length;
  st.photos.forEach(p => {
    const b = document.createElement("button");
    b.className = "thumb"; b.dataset.id = p.id; b.title = "Colocar no espaço selecionado";
    b.innerHTML = '<img alt=""><span class="tk"></span>';
    b.querySelector("img").src = p.thumb;
    b.querySelector(".tk").textContent = shortName(p.name);
    b.title = p.name || "";
    b.addEventListener("click", () => assignPhoto(p.id));
    tray.appendChild(b);
  });
  renderTrayMarks(); renderOrderChips(); renderHome();
}
function renderTrayMarks(){
  $$("#tray .thumb").forEach(b => {
    const idx = st.slots.findIndex(s => s.photoId === b.dataset.id);
    b.classList.toggle("used", idx >= 0);
    let n = b.querySelector(".n");
    if (idx >= 0){ if (!n){ n = document.createElement("span"); n.className = "n"; b.appendChild(n); } n.textContent = idx + 1; }
    else if (n) n.remove();
  });
}
function assignPhoto(id){
  syncSlots();
  const prev = st.slots.findIndex(s => s.photoId === id);
  const target = st.slots[st.sel];
  if (prev >= 0 && prev !== st.sel){ st.slots[prev].photoId = target.photoId; st.slots[prev].zoom = 1; st.slots[prev].ox = 0; st.slots[prev].oy = 0; }
  target.photoId = id; target.zoom = 1; target.ox = 0; target.oy = 0;
  const nextEmpty = st.slots.findIndex(s => !s.photoId);
  if (nextEmpty >= 0) st.sel = nextEmpty;
  draw(); syncAdjUI();
}
function autoFill(){
  syncSlots();
  st.slots.forEach((s, i) => { const p = st.photos[i]; s.photoId = p ? p.id : null; s.zoom = 1; s.ox = 0; s.oy = 0; });
  st.sel = 0; draw(); syncAdjUI();
}
armButton($("#clearPhotos"), "Limpar fotos", clearSession);
$("#autoFill").addEventListener("click", () => { if (!st.photos.length) return toast("Adicione fotos primeiro"); autoFill(); });

/* ---------- AI pick ---------- */
$("#aiPick").addEventListener("click", async () => {
  if (!cap.sample) return;
  if (st.photos.length < 2) return toast("Adicione pelo menos 2 fotos");
  const btn = $("#aiPick"), status = $("#aiStatus");
  const max = Math.min(cap.aiImages || 10, 20, st.photos.length);
  const pool = st.photos.slice(0, max);
  const cs = cells();
  const shapes = cs.map((c, i) => "espaço " + (i + 1) + ": " + (c.w / c.h > 1.15 ? "horizontal" : c.w / c.h < .87 ? "vertical" : "quadrado"));
  btn.disabled = true; status.textContent = "A IA está olhando as fotos…";
  try{
    const blobs = await Promise.all(pool.map(p => new Promise(res => {
      const s = 640 / Math.max(p.work.width, p.work.height), c = document.createElement("canvas");
      c.width = Math.round(p.work.width * s); c.height = Math.round(p.work.height * s);
      c.getContext("2d").drawImage(p.work, 0, 0, c.width, c.height);
      c.toBlob(res, "image/jpeg", .82);
    })));
    const prompt = "Você ajuda a equipe de mídia de uma igreja a montar posts para Instagram e Facebook. " +
      "Seguem " + pool.length + " fotos de uma reunião, numeradas de 0 a " + (pool.length - 1) + " na ordem em que aparecem. " +
      "A montagem tem " + cs.length + " espaço(s), de cima para baixo e da esquerda para a direita: " + shapes.join("; ") + ". " +
      "Escolha a melhor foto para cada espaço: nítida, bem exposta, sem olhos fechados ou caretas, com emoção e boa composição. " +
      "Evite fotos quase iguais, busque variedade (ex.: pastor no altar e pessoas participando) e combine o formato da foto com o formato do espaço. " +
      "Não repita fotos. Responda só com JSON no formato {\"escolhas\":[numero_da_foto_para_espaco_1, ...], \"motivo\":\"frase curta em português\"}.";
    const out = await cap.sample.json(prompt, { images: blobs, modelTier: "default" });
    const picks = Array.isArray(out && out.escolhas) ? out.escolhas : [];
    syncSlots();
    const used = new Set();
    st.slots.forEach((s, i) => {
      const k = picks[i];
      if (Number.isInteger(k) && pool[k] && !used.has(k)){ s.photoId = pool[k].id; used.add(k); }
      s.zoom = 1; s.ox = 0; s.oy = 0;
    });
    st.sel = 0; draw(); syncAdjUI();
    status.textContent = (out && out.motivo ? out.motivo + " " : "") + "Não gostou de alguma? Toque no espaço e escolha outra foto.";
  }catch(e){
    status.textContent = e && e.code === "not_granted" ? "A IA não foi autorizada neste aparelho." :
      e && e.code === "rate_limited" ? "Muitos pedidos seguidos. Tente de novo em instantes." : "A IA não conseguiu escolher agora. Use Preencher em ordem.";
  }finally{ btn.disabled = false; }
});

/* ---------- Pan, pinça e zoom ---------- */
function attachPanZoom(cv, pick, onChange, ex){
  const pts = new Map(); let g = null;
  const toC = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height }; };
  const pan = (t, dx, dy) => {
    const { cell, slot, img } = t;
    const sc = Math.max(cell.w / img.width, cell.h / img.height) * slot.zoom;
    const sx = img.width * sc - cell.w, sy = img.height * sc - cell.h;
    if (sx > 1) slot.ox = clamp(slot.ox - 2 * dx / sx, -1, 1);
    if (sy > 1) slot.oy = clamp(slot.oy - 2 * dy / sy, -1, 1);
  };
  cv.addEventListener("pointerdown", e => {
    const p = toC(e); pts.set(e.pointerId, p);
    try{ cv.setPointerCapture(e.pointerId); }catch(_){}
    if (pts.size === 1){ const t = pick(p); g = t ? { t, last: p, dist: 0 } : null; if (g && ex && ex.on()){ ex.paint(g.t, p, p); onChange(); } }
    else if (pts.size === 2 && g){ const [a, b] = [...pts.values()]; g.dist = Math.hypot(a.x - b.x, a.y - b.y) || 1; g.z0 = g.t.slot.zoom; }
  });
  cv.addEventListener("pointermove", e => {
    if (!pts.has(e.pointerId)) return;
    const p = toC(e); pts.set(e.pointerId, p);
    if (!g) return;
    if (ex && ex.on()){ if (pts.size === 1){ ex.paint(g.t, g.last, p); g.last = p; onChange(); } return; }
    if (pts.size >= 2 && g.dist){
      const [a, b] = [...pts.values()];
      g.t.slot.zoom = clamp(g.z0 * Math.hypot(a.x - b.x, a.y - b.y) / g.dist, 1, 4);
      onChange(); return;
    }
    pan(g.t, p.x - g.last.x, p.y - g.last.y); g.last = p; onChange();
  });
  const up = e => {
    pts.delete(e.pointerId);
    if (!pts.size) g = null;
    else if (g){ g.last = [...pts.values()][0]; g.dist = 0; }
  };
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  cv.addEventListener("wheel", e => {
    if (ex && ex.on()) return;
    const t = pick(toC(e)); if (!t) return;
    e.preventDefault(); t.slot.zoom = clamp(t.slot.zoom * (e.deltaY < 0 ? 1.06 : 1 / 1.06), 1, 4); onChange();
  }, { passive: false });
}
attachPanZoom($("#pv"), p => {
  const cs = cells();
  const i = cs.findIndex(c => p.x >= c.x && p.x < c.x + c.w && p.y >= c.y && p.y < c.y + c.h);
  if (i < 0) return null;
  if (st.sel !== i){ st.sel = i; draw(); syncAdjUI(); }
  const slot = st.slots[i], ph = slot && st.photos.find(q => q.id === slot.photoId);
  return ph ? { cell: cs[i], slot, img: ph.work, ph } : null;
}, () => draw(), { on: () => !!st.erase, paint: (t, a, b) => paintMontMask(t, a, b) });

/* ---------- Remover objeto na montagem ---------- */
st.erase = false; st.eMask = null; st.eFor = null; st.eBrush = 40; const eUndo = [];
function slotXf(cell, slot, img){
  const sc = Math.max(cell.w / img.width, cell.h / img.height) * slot.zoom;
  const dw = img.width * sc, dh = img.height * sc;
  return { sc, x: cell.x - (dw - cell.w) * (slot.ox + 1) / 2, y: cell.y - (dh - cell.h) * (slot.oy + 1) / 2 };
}
function paintMontMask(t, a, b){
  const img = t.img;
  if (!st.eMask || st.eFor !== t.ph.id || st.eMask.width !== img.width || st.eMask.height !== img.height){
    st.eMask = document.createElement("canvas"); st.eMask.width = img.width; st.eMask.height = img.height; st.eFor = t.ph.id; st.eDirty = false;
  }
  const x = slotXf(t.cell, t.slot, img), m = st.eMask.getContext("2d");
  m.save(); m.beginPath(); m.rect((t.cell.x - x.x) / x.sc, (t.cell.y - x.y) / x.sc, t.cell.w / x.sc, t.cell.h / x.sc); m.clip();
  m.strokeStyle = "#fff"; m.lineCap = m.lineJoin = "round"; m.lineWidth = st.eBrush / x.sc;
  m.beginPath(); m.moveTo((a.x - x.x) / x.sc, (a.y - x.y) / x.sc); m.lineTo((b.x - x.x) / x.sc, (b.y - x.y) / x.sc); m.stroke(); m.restore();
  st.eDirty = true;
}
function drawMontMask(ctx){
  if (!st.erase || !st.eMask || !st.eDirty) return;
  const cs = cells();
  cs.forEach((cell, i) => {
    const slot = st.slots[i]; if (!slot || slot.photoId !== st.eFor) return;
    const ph = st.photos.find(p => p.id === slot.photoId); if (!ph) return;
    const x = slotXf(cell, slot, ph.work), tmp = document.createElement("canvas"); tmp.width = st.eMask.width; tmp.height = st.eMask.height;
    const tc = tmp.getContext("2d"); tc.drawImage(st.eMask, 0, 0); tc.globalCompositeOperation = "source-in"; tc.fillStyle = "rgba(255,40,60,.55)"; tc.fillRect(0, 0, tmp.width, tmp.height);
    ctx.save(); ctx.beginPath(); ctx.rect(cell.x, cell.y, cell.w, cell.h); ctx.clip();
    ctx.drawImage(tmp, x.x, x.y, ph.work.width * x.sc, ph.work.height * x.sc); ctx.restore();
  });
}
function setErase(on){
  st.erase = on; $("#eraseMBar").hidden = !on; $("#eraseMBtn").setAttribute("aria-pressed", on);
  if (!on){ st.eMask = null; st.eDirty = false; }
  draw();
}
function photoRefresh(ph){
  ph.proc = null; ph.procKey = "";
  const c = ph.work, tc = document.createElement("canvas"), ts = 240 / Math.max(c.width, c.height);
  tc.width = Math.round(c.width * ts); tc.height = Math.round(c.height * ts); tc.getContext("2d").drawImage(c, 0, 0, tc.width, tc.height);
  ph.thumb = tc.toDataURL("image/jpeg", .8);
  sessSavePhoto(ph, ph.seq || Date.now()); renderTray(); draw();
}
$("#eraseMBtn").addEventListener("click", () => {
  const s = st.slots[st.sel]; if (!s || !s.photoId) return toast("Toque num espaço com foto primeiro");
  setErase(!st.erase); if (st.erase) toast("Pinte o que quer sumir", 2400);
});
$("#eraseMDone").addEventListener("click", () => setErase(false));
$("#eraseMClear").addEventListener("click", () => { st.eMask = null; st.eDirty = false; draw(); });
bindRange("brushM", v => v, v => { st.eBrush = v; });
$("#eraseMGo").addEventListener("click", async () => {
  const ph = st.photos.find(p => p.id === st.eFor);
  if (!ph || !st.eMask || !st.eDirty) return toast("Pinte com o dedo o que quer apagar");
  let w = ph.work;
  if (!w.getContext){ const c = document.createElement("canvas"); c.width = w.width; c.height = w.height; c.getContext("2d").drawImage(w, 0, 0); w = ph.work = c; }
  const copy = document.createElement("canvas"); copy.width = w.width; copy.height = w.height; copy.getContext("2d").drawImage(w, 0, 0);
  eUndo.push({ id: ph.id, c: copy }); if (eUndo.length > 8) eUndo.shift();
  const sm = document.createElement("canvas"); sm.width = st.eMask.width; sm.height = st.eMask.height;
  const sx = sm.getContext("2d"); softMask(sx, st.eMask);
  toast("Apagando…", 1500); await new Promise(r => setTimeout(r, 30));
  const ok = inpaint(w, sm);
  st.eMask = null; st.eDirty = false; photoRefresh(ph);
  toast(ok ? "Apagado. Não ficou bom? Toque em Desfazer." : "Nada marcado", 3000);
});
$("#eraseMUndo").addEventListener("click", () => {
  const u = eUndo.pop(); if (!u) return toast("Nada para desfazer");
  const ph = st.photos.find(p => p.id === u.id); if (!ph) return;
  ph.work = u.c; st.eMask = null; st.eDirty = false; photoRefresh(ph);
});
function syncFrameControls(){
  const s = st.slots[st.sel];
  $("#zbar").hidden = !(s && s.photoId);
  if (st.erase && !(s && s.photoId)) setErase(false);
  $("#zoom").value = s ? s.zoom : 1;
}
const zoomBy = f => { const s = st.slots[st.sel]; if (s && s.photoId){ s.zoom = clamp(s.zoom * f, 1, 4); draw(); } };
$("#zoom").addEventListener("input", e => { const s = st.slots[st.sel]; if (s){ s.zoom = +e.target.value; draw(); } });
$("#zIn").addEventListener("click", () => zoomBy(1.15));
$("#zOut").addEventListener("click", () => zoomBy(1 / 1.15));
/* Inverter (espelhar) e girar a foto do espaço selecionado */
function transformPhoto(kind){
  const s = st.slots[st.sel], ph = s && st.photos.find(p => p.id === s.photoId);
  if (!ph) return toast("Toque num espaço com foto primeiro");
  const src = ph.work, c = document.createElement("canvas"), x = c.getContext("2d");
  if (kind === "rot"){ c.width = src.height; c.height = src.width; x.translate(c.width, 0); x.rotate(Math.PI / 2); }
  else { c.width = src.width; c.height = src.height; x.translate(c.width, 0); x.scale(-1, 1); }
  x.drawImage(src, 0, 0);
  ph.work = c; ph.proc = null; ph.procKey = "";
  const tc = document.createElement("canvas"), ts = 240 / Math.max(c.width, c.height);
  tc.width = Math.round(c.width * ts); tc.height = Math.round(c.height * ts); tc.getContext("2d").drawImage(c, 0, 0, tc.width, tc.height);
  ph.thumb = tc.toDataURL("image/jpeg", .8);
  if (kind === "rot"){ s.zoom = 1; s.ox = 0; s.oy = 0; } else s.ox = -s.ox;
  sessSavePhoto(ph, ph.seq || Date.now());
  renderTray(); draw();
  toast(kind === "rot" ? "Foto girada" : "Foto invertida");
}
$("#flipBtn").addEventListener("click", () => transformPhoto("flip"));
$("#rotBtn").addEventListener("click", () => transformPhoto("rot"));
$("#centerBtn").addEventListener("click", () => { const s = st.slots[st.sel]; if (s){ s.ox = 0; s.oy = 0; s.zoom = 1; draw(); } });
$("#clearSlot").addEventListener("click", () => { const s = st.slots[st.sel]; if (s){ s.photoId = null; draw(); syncAdjUI(); } });

/* ---------- Texto na montagem ---------- */
const DIAS = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
st.tx = { text: "", size: 64, y: 9, color: "#ffffff", style: "sombra" };
const TX_COLORS = [["#ffffff", "Branco"], ["#111111", "Preto"], ["#d4262e", "Vermelho"], ["#d9b45a", "Dourado"]];
const TX_STYLES = [["sombra", "Sombra"], ["faixa", "Faixa"], ["contorno", "Contorno"], ["nada", "Simples"]];
function roundRect(ctx, x, y, w, h, r){
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function drawText(ctx, W, H, tx){
  const t = (tx.text || "").trim(); if (!t) return;
  const size = tx.size * W / 1080;
  ctx.save();
  ctx.font = "800 " + size + "px Archivo, sans-serif";
  const lines = wrapLines(ctx, t, W * .86);
  const lh = size * 1.15, bh = lines.length * lh;
  const top = clamp(H * tx.y / 100 - bh / 2, size * .4, H - bh - size * .4);
  ctx.textAlign = "center"; ctx.textBaseline = "top";
  const dark = tx.color === "#111111";
  if (tx.style === "faixa"){
    const mw = Math.max(...lines.map(l => ctx.measureText(l).width)), px = size * .55, py = size * .32;
    ctx.fillStyle = dark ? "rgba(255,255,255,.8)" : "rgba(0,0,0,.55)";
    roundRect(ctx, W / 2 - mw / 2 - px, top - py, mw + px * 2, bh - (lh - size) + py * 2, size * .28); ctx.fill();
  }
  if (tx.style === "contorno"){
    ctx.lineWidth = Math.max(2, size * .1); ctx.lineJoin = "round"; ctx.strokeStyle = dark ? "#ffffff" : "#000000";
    lines.forEach((l, i) => ctx.strokeText(l, W / 2, top + i * lh));
  }
  if (tx.style === "sombra"){ ctx.shadowColor = "rgba(0,0,0,.6)"; ctx.shadowBlur = size * .35; ctx.shadowOffsetY = size * .06; }
  ctx.fillStyle = tx.color;
  lines.forEach((l, i) => ctx.fillText(l, W / 2, top + i * lh));
  ctx.restore();
}
function chipGroup(box, opts, get, set, render){
  box.innerHTML = "";
  opts.forEach(([v, label, html]) => {
    const b = document.createElement("button"); b.className = "chip txt"; b.setAttribute("aria-pressed", get() === v);
    if (html) b.innerHTML = html; const sp = document.createElement("span"); sp.textContent = label; b.appendChild(sp);
    b.addEventListener("click", () => { set(v); chipGroup(box, opts, get, set, render); render(); });
    box.appendChild(b);
  });
}
function syncTxUI(){
  $("#txIn").value = st.tx.text;
  $("#txSize").value = st.tx.size; $("#txSizeV").textContent = st.tx.size;
  $("#txY").value = st.tx.y; $("#txYV").textContent = st.tx.y + "%";
  chipGroup($("#txColors"), TX_COLORS.map(([v, n]) => [v, n, '<span class="sw" style="background:' + v + '"></span>']), () => st.tx.color, v => { st.tx.color = v; }, draw);
  chipGroup($("#txStyles"), TX_STYLES, () => st.tx.style, v => { st.tx.style = v; }, draw);
}
$("#txIn").addEventListener("input", e => { st.tx.text = e.target.value; draw(); });
function addTxLine(t){ st.tx.text = st.tx.text.trim() ? st.tx.text.replace(/\s+$/, "") + "\n" + t : t; syncTxUI(); draw(); }
$("#txDate").addEventListener("click", () => { const d = new Date(); addTxLine(DIAS[d.getDay()] + ", " + d.getDate() + " de " + MESES[d.getMonth()]); });
$("#txWeek").addEventListener("click", () => addTxLine(DIAS[new Date().getDay()]));
$("#txClear").addEventListener("click", () => { st.tx.text = ""; syncTxUI(); draw(); });
$$("[data-ty]").forEach(b => b.addEventListener("click", () => { st.tx.y = +b.dataset.ty; syncTxUI(); draw(); }));
bindRange("txSize", v => v, v => { st.tx.size = v; draw(); });
bindRange("txY", v => v + "%", v => { st.tx.y = v; draw(); });

/* ---------- Model pane ---------- */
function layoutSVG(l, w = 40, h = 50){
  const cs = computeCells(l, w, h, 1.5);
  return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + " " + h + '" aria-hidden="true">' +
    cs.map(c => '<rect x="' + c.x + '" y="' + c.y + '" width="' + c.w + '" height="' + c.h + '" rx="1.5" fill="currentColor" opacity=".55"/>').join("") + "</svg>";
}
function moldFmt(){
  const im = st.logoId && logoImgs.get(st.logoId); if (!im || !(im.naturalWidth || im.width)) return null;
  const h = Math.round(1080 * (im.naturalHeight || im.height) / (im.naturalWidth || im.width));
  if (h < 700 || h > 2000) return null;
  return { id: "mold", name: "Moldura", w: 1080, h };
}
function renderFormats(){
  const box = $("#fmtChips"); box.innerHTML = "";
  const mf = moldFmt();
  if (st.fmt.id === "mold" && mf && mf.h !== st.fmt.h) st.fmt = mf;
  (mf ? FORMATS.concat(mf) : FORMATS).forEach(f => {
    const b = document.createElement("button"); b.className = "chip"; b.setAttribute("aria-pressed", f === st.fmt || (f.id === "mold" && st.fmt.id === "mold"));
    const w = 36, h = Math.round(36 * f.h / f.w);
    b.innerHTML = '<svg width="' + w + '" height="' + h + '" aria-hidden="true"><rect width="' + w + '" height="' + h + '" rx="3" fill="currentColor" opacity=".55"/></svg>' + f.name;
    b.addEventListener("click", () => {
      st.fmt = f;
      if (f.id === "mold" && !logoTravada()){ st.logoLivre = true; logoMark(); st.logoSize = 100; st.logoBottom = 0; setLogoSliders(); saveLogoPos(); toast("Moldura encaixada na tela inteira", 2400); }
      renderFormats(); draw();
    });
    box.appendChild(b);
  });
}
function renderLayoutChips(){
  const box = $("#layoutChips"); box.innerHTML = "";
  allLayouts().forEach(l => {
    const b = document.createElement("button"); b.className = "chip"; b.setAttribute("aria-pressed", l.id === st.layoutId);
    b.innerHTML = layoutSVG(l) + '<span></span>'; b.querySelector("span").textContent = l.name;
    b.addEventListener("click", () => { st.layoutId = l.id; renderLayoutChips(); draw(); });
    box.appendChild(b);
  });
}
$("#gap").addEventListener("input", e => { st.gap = +e.target.value; $("#gapV").textContent = st.gap; draw(); });

/* ---------- Adjustments pane ---------- */
const SLIDERS = {
  light: [["exposure", "Exposição", -2, 2, .05], ["brightness", "Brilho", -100, 100, 1], ["contrast", "Contraste", -100, 100, 1],
    ["highlights", "Realces", -100, 100, 1], ["shadows", "Sombras", -100, 100, 1], ["whites", "Brancos", -100, 100, 1], ["blacks", "Pretos", -100, 100, 1], ["clarity", "Clareza", -100, 100, 1]],
  color: [["temperature", "Temperatura", -100, 100, 1], ["tint", "Matiz", -100, 100, 1], ["vibrance", "Vibração", -100, 100, 1], ["saturation", "Saturação", -100, 100, 1]],
};
function curPhoto(){ const s = st.slots[st.sel]; return s && st.photos.find(p => p.id === s.photoId); }
function buildSliders(){
  for (const grp of ["light", "color"]){
    const box = $("#sl-" + grp);
    SLIDERS[grp].forEach(([k, name, mn, mx, step]) => {
      const lab = document.createElement("label"); lab.className = "sl";
      lab.innerHTML = '<span></span><input type="range"><span class="v"></span>';
      lab.firstChild.textContent = name;
      const inp = lab.querySelector("input"); inp.min = mn; inp.max = mx; inp.step = step; inp.value = 0; inp.dataset.k = k;
      const dec = step < 1 ? 2 : 0, snap = v => +clamp(Math.round(v / step) * step, mn, mx).toFixed(dec);
      const apply = v => { const p = curPhoto(); if (!p) return; p.adj[k] = v; lab.querySelector(".v").textContent = fmtV(k, v); drawQuick(); saveSession(); };
      let guard = null, tmr = 0, rep = 0;
      const stop = () => { clearTimeout(tmr); clearInterval(rep); guard = null; };
      const once = () => { if (!guard) return; guard.v = snap(guard.v + guard.dir * step); inp.value = guard.v; apply(guard.v); };
      // toque na barra, ao lado da bolinha: anda um passo (segurando, repete). Arrastar a bolinha continua normal.
      inp.addEventListener("pointerdown", e => {
        stop(); if (inp.disabled || !curPhoto()) return;
        const r = inp.getBoundingClientRect(), tw = 26, frac = (+inp.value - mn) / (mx - mn), cx = r.left + tw / 2 + frac * (r.width - tw);
        if (Math.abs(e.clientX - cx) <= 24) return;
        guard = { dir: e.clientX > cx ? 1 : -1, v: +inp.value };
        once(); tmr = setTimeout(() => { rep = setInterval(once, 75); }, 420);
      });
      ["pointerup", "pointercancel", "lostpointercapture"].forEach(ev => inp.addEventListener(ev, stop));
      inp.addEventListener("input", () => {
        if (guard){ inp.value = guard.v; return; }
        apply(+inp.value);
      });
      const reset = () => { const p = curPhoto(); if (!p) return; stop(); p.adj[k] = 0; syncAdjUI(); draw(); };
      inp.addEventListener("dblclick", reset);
      lab.querySelector(".v").addEventListener("click", e => { e.preventDefault(); reset(); });
      lab.firstChild.addEventListener("dblclick", reset);
      box.appendChild(lab);
    });
  }
}
const fmtV = (k, v) => k === "exposure" ? (v > 0 ? "+" : "") + v.toFixed(2) : (v > 0 ? "+" : "") + v;
function syncAdjUI(){
  const p = curPhoto();
  $("#adjTarget").textContent = p ? "Editando a foto do espaço " + (st.sel + 1) + ". Toque ao lado da bolinha para um passo, ou arraste." : "Selecione um espaço com foto para editar.";
  $$("#p-ajustes input[type=range]").forEach(inp => {
    const k = inp.dataset.k; inp.disabled = !p;
    const v = p ? p.adj[k] : 0; inp.value = v; inp.parentElement.querySelector(".v").textContent = fmtV(k, v);
  });
  drawCurve();
}
$("#autoAdj").addEventListener("click", () => { const p = curPhoto(); if (!p) return toast("Selecione um espaço com foto"); autoAdjust(p); syncAdjUI(); draw(); });
$("#resetAdj").addEventListener("click", () => { const p = curPhoto(); if (!p) return; p.adj = defaultAdj(); syncAdjUI(); draw(); });
$("#copyAdj").addEventListener("click", () => {
  const p = curPhoto(); if (!p) return toast("Selecione um espaço com foto");
  st.photos.forEach(q => { if (q !== p) q.adj = JSON.parse(JSON.stringify(p.adj)); });
  draw(); toast("Ajustes aplicados em todas as fotos");
});

/* Curve editor */
let curveSel = -1, curveDrag = false;
function drawCurve(){
  const cv = $("#curve"), ctx = cv.getContext("2d"), S = cv.width, pd = 16, A = S - pd * 2;
  const css = getComputedStyle(document.documentElement);
  ctx.clearRect(0, 0, S, S);
  ctx.strokeStyle = css.getPropertyValue("--line"); ctx.lineWidth = 2;
  for (let i = 0; i <= 4; i++){ const v = pd + A * i / 4; ctx.beginPath(); ctx.moveTo(pd, v); ctx.lineTo(pd + A, v); ctx.moveTo(v, pd); ctx.lineTo(v, pd + A); ctx.stroke(); }
  const p = curPhoto(); const pts = p ? p.adj.curve : [[0, 0], [1, 1]];
  const lut = curveLUT(pts);
  ctx.strokeStyle = css.getPropertyValue("--text"); ctx.lineWidth = 4; ctx.beginPath();
  for (let i = 0; i < 256; i++){ const x = pd + A * i / 255, y = pd + A * (1 - lut[i]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  ctx.stroke();
  pts.forEach((q, i) => {
    ctx.beginPath(); ctx.arc(pd + A * q[0], pd + A * (1 - q[1]), i === curveSel ? 14 : 10, 0, Math.PI * 2);
    ctx.fillStyle = i === curveSel ? css.getPropertyValue("--accent") : css.getPropertyValue("--panel"); ctx.fill();
    ctx.strokeStyle = css.getPropertyValue("--text"); ctx.lineWidth = 3; ctx.stroke();
  });
}
(() => {
  const cv = $("#curve");
  const pos = e => { const r = cv.getBoundingClientRect(), pd = 16 / cv.width * r.width, A = r.width - 2 * pd;
    return [clamp((e.clientX - r.left - pd) / A), clamp(1 - (e.clientY - r.top - pd) / A)]; };
  cv.addEventListener("pointerdown", e => {
    const p = curPhoto(); if (!p) return;
    const [x, y] = pos(e), pts = p.adj.curve;
    let best = -1, bd = .06;
    pts.forEach((q, i) => { const d = Math.hypot(q[0] - x, q[1] - y); if (d < bd){ bd = d; best = i; } });
    if (best < 0){ pts.push([x, y]); pts.sort((a, b) => a[0] - b[0]); best = pts.findIndex(q => q[0] === x && q[1] === y); }
    curveSel = best; curveDrag = true; cv.setPointerCapture(e.pointerId); drawCurve(); draw();
  });
  cv.addEventListener("pointermove", e => {
    if (!curveDrag) return; const p = curPhoto(); if (!p) return;
    const pts = p.adj.curve, [x, y] = pos(e), i = curveSel;
    if (i === 0) pts[i] = [0, y]; else if (i === pts.length - 1) pts[i] = [1, y];
    else pts[i] = [clamp(x, pts[i - 1][0] + .02, pts[i + 1][0] - .02), y];
    drawCurve(); drawQuick();
  });
  const up = () => { curveDrag = false; draw(); };
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
})();
function setCurve(pts){ const p = curPhoto(); if (!p) return; p.adj.curve = pts; curveSel = -1; drawCurve(); draw(); }
$("#curveS").addEventListener("click", () => setCurve([[0, 0], [.25, .2], [.75, .82], [1, 1]]));
$("#curveFade").addEventListener("click", () => setCurve([[0, .08], [.5, .52], [1, 1]]));
$("#curveReset").addEventListener("click", () => setCurve([[0, 0], [1, 1]]));
$("#curveDel").addEventListener("click", () => {
  const p = curPhoto(); if (!p) return; const pts = p.adj.curve;
  if (curveSel > 0 && curveSel < pts.length - 1){ pts.splice(curveSel, 1); curveSel = -1; drawCurve(); draw(); }
  else toast("Toque num ponto do meio da curva para remover");
});

/* ---------- Logo pane ---------- */
function logoSrc(l){ return l.path ? pub(l.path) : l.data; }
function bindRange(id, fmt, fn){
  const el = $("#" + id), v = $("#" + id + "V");
  el.addEventListener("input", () => { v.textContent = fmt(+el.value); fn(+el.value); });
}
/* Aplicar em todas / desfazer / refazer */
st.logoAll = !!LS.get("logoAll", false);
const logoHist = { undo: [], redo: [], last: 0 };
function logoState(){
  return { logoId: st.logoId, logoSize: st.logoSize, logoBottom: st.logoBottom, logoTopId: st.logoTopId, logoTopSize: st.logoTopSize, logoTopY: st.logoTopY,
    pos: JSON.stringify(LS.get("logoPos", {})), posTop: JSON.stringify(LS.get("logoPosTop", {})) };
}
function logoMark(){
  const now = Date.now();
  if (now - logoHist.last > 700){ logoHist.undo.push(logoState()); if (logoHist.undo.length > 30) logoHist.undo.shift(); logoHist.redo = []; }
  logoHist.last = now; syncLogoHist();
}
function syncLogoHist(){ $("#logoUndo").disabled = !logoHist.undo.length; $("#logoRedo").disabled = !logoHist.redo.length; }
function logoApplyState(sv){
  const prevPos = LS.get("logoPos", {});
  LS.set("logoPos", JSON.parse(sv.pos)); LS.set("logoPosTop", JSON.parse(sv.posTop));
  st.logoId = sv.logoId; st.logoSize = sv.logoSize; st.logoBottom = sv.logoBottom;
  st.logoTopId = sv.logoTopId; st.logoTopSize = sv.logoTopSize; st.logoTopY = sv.logoTopY;
  setLogoSliders(); syncTopSliders(); renderLogoChips(); draw();
  if (st.isAdmin && SB){ // devolve o tamanho salvo para a equipe nas logos que mudaram
    const now = JSON.parse(sv.pos);
    Object.keys(Object.assign({}, prevPos, now)).forEach(id => {
      const a = prevPos[id], b = now[id];
      if (b && (!a || a.size !== b.size || a.bottom !== b.bottom)) SB.from("logos").update({ size: b.size, bottom: b.bottom }).eq("id", id).then(() => { const l = st.logos.find(x => x.id === id); if (l) logoSaved(l, b.size, b.bottom); });
    });
  }
}
$("#logoUndo").addEventListener("click", () => { const sv = logoHist.undo.pop(); if (!sv) return; logoHist.redo.push(logoState()); logoApplyState(sv); logoHist.last = 0; syncLogoHist(); });
$("#logoRedo").addEventListener("click", () => { const sv = logoHist.redo.pop(); if (!sv) return; logoHist.undo.push(logoState()); logoApplyState(sv); logoHist.last = 0; syncLogoHist(); });
function syncLogoAll(){
  const b = $("#logoAllBtn"); b.setAttribute("aria-pressed", st.logoAll);
  const l = st.logos.find(x => x.id === st.logoId), f = l ? logoFolder(l) : "";
  $("#logoAllLbl").textContent = st.logoAll ? "Aplicar em todas" : "Só nesta logo";
  $("#logoAllInfo").textContent = st.logoAll ? "Ligado: o tamanho e a posição vão para todas as logos da pasta " + (f || "") + "." : "Desligado: o tamanho muda só na logo escolhida.";
}
$("#logoAllBtn").addEventListener("click", () => { st.logoAll = !st.logoAll; LS.set("logoAll", st.logoAll); syncLogoAll(); });
syncLogoAll();
/* Padrão da equipe: logo com tamanho salvo pelo administrador fica travada para todos. O próprio administrador precisa destravar para mudar. */
function logoPadrao(){ const l = st.logos.find(x => x.id === st.logoId); return l && l.size != null ? l : null; }
function logoTravada(){ return !!logoPadrao() && !(st.isAdmin && st.logoLivre); }
function usaPadrao(){
  const t = logoTravada(), l = logoPadrao();
  if (t){
    const s = +l.size, b = +(l.bottom != null ? l.bottom : 4.5);
    if (st.logoSize !== s || st.logoBottom !== b){ st.logoSize = s; st.logoBottom = b; setLogoSliders(); }
  }
  const k = [t, !!l, !!st.isAdmin, !!st.logoLivre, st.logoId].join(); if (k === st._travaK) return; st._travaK = k;
  $("#logoSize").disabled = $("#logoBottom").disabled = t;
  $("#logoTools").hidden = $("#logoAllInfo").hidden = t;
  $("#logoPad").hidden = !st.logoId || (!l && !st.isAdmin); $("#logoPad").classList.toggle("livre", !t);
  $("#logoPadT").textContent = t ? "Travado no padrão da equipe" : l ? "Mudando o padrão da equipe" : "Esta logo ainda não tem padrão";
  $("#logoPadS").textContent = t ? (st.isAdmin ? "Vale igual para todos. Destrave só para mudar o padrão." : "Só o administrador muda o tamanho e a posição.") : l ? "O que você ajustar vale para todos. Trave quando terminar." : "Ajuste o tamanho e trave: fica igual para todos.";
  const b = $("#logoPadB"); b.hidden = !st.isAdmin; b.textContent = t ? "Destravar" : "Travar";
}
$("#logoPadB").addEventListener("click", () => {
  if (!st.isAdmin) return;
  if (logoTravada()) st.logoLivre = true;
  else { if (!logoPadrao()) saveLogoPos(); st.logoLivre = false; toast("Padrão travado para toda a equipe"); }
  usaPadrao();
});
["logoSize", "logoBottom"].forEach(id => $("#" + id).closest("label").addEventListener("click", () => {
  if (logoTravada()) toast(st.isAdmin ? "Está travado no padrão. Toque em Destravar ali em cima para mudar." : "Travado no padrão da equipe. Só o administrador muda.", 3400);
}));
function mexeLogo(k, v){ if (!st.logoId) return toast("Escolha primeiro a logo ali em cima"); if (logoTravada()){ usaPadrao(); setLogoSliders(); return; } st.logoLivre = true; logoMark(); st[k] = v; draw(); saveLogoPos(); }
bindRange("logoSize", v => v + "%", v => mexeLogo("logoSize", v));
bindRange("logoBottom", v => v + "%", v => mexeLogo("logoBottom", v));
bindRange("logoTopSize", v => v + "%", v => { logoMark(); st.logoTopSize = v; draw(); saveLogoTopPos(); });
bindRange("logoTopY", v => v + "%", v => { logoMark(); st.logoTopY = v; draw(); saveLogoTopPos(); });
/* Cada logo lembra o próprio tamanho e posição */
function setLogoSliders(){
  $("#logoSize").value = st.logoSize; $("#logoSizeV").textContent = st.logoSize + "%";
  $("#logoBottom").value = st.logoBottom; $("#logoBottomV").textContent = st.logoBottom + "%";
}
function applyLogoPos(){
  if (!st.logoId) return;
  const loc = LS.get("logoPos", {})[st.logoId], l = st.logos.find(x => x.id === st.logoId);
  const pos = loc || (l && l.size != null ? { size: +l.size, bottom: +(l.bottom != null ? l.bottom : 4.5) } : null);
  if (pos){ st.logoSize = pos.size; st.logoBottom = pos.bottom; }
  setLogoSliders();
}
/* ajuste novo do administrador chega para todos uma vez; depois cada um pode mexer sem perder ao voltar para o app */
const logoKey = l => +l.size + "|" + +(l.bottom != null ? l.bottom : 4.5);
function logoServerSync(){
  const seen = LS.get("logoSeen", {}), pos = LS.get("logoPos", {}); let cur = false, ch = false;
  st.logos.forEach(l => {
    if (l.size == null || seen[l.id] === logoKey(l)) return;
    seen[l.id] = logoKey(l); pos[l.id] = { size: +l.size, bottom: +(l.bottom != null ? l.bottom : 4.5) }; ch = true;
    if (l.id === st.logoId) cur = true;
  });
  if (ch){ LS.set("logoSeen", seen); LS.set("logoPos", pos); }
  return cur;
}
function logoSaved(l, size, bottom){ l.size = size; l.bottom = bottom; const seen = LS.get("logoSeen", {}); seen[l.id] = logoKey(l); LS.set("logoSeen", seen); }
let logoPosTimer = 0;
function logoTargets(id){
  const l = st.logos.find(x => x.id === id);
  if (!st.logoAll || !l) return [id];
  const f = logoFolder(l); return st.logos.filter(x => logoFolder(x) === f).map(x => x.id);
}
function saveLogoPos(){
  const id = st.logoId; if (!id) return;
  const ids = logoTargets(id);
  const all = LS.get("logoPos", {}); ids.forEach(k => { all[k] = { size: st.logoSize, bottom: st.logoBottom }; }); LS.set("logoPos", all);
  if (!st.isAdmin || !SB) return;
  st.logos.forEach(l => { if (ids.includes(l.id)){ l.size = st.logoSize; l.bottom = st.logoBottom; } });
  clearTimeout(logoPosTimer);
  const size = st.logoSize, bottom = st.logoBottom;
  logoPosTimer = setTimeout(async () => {
    const r = await SB.from("logos").update({ size, bottom }).in("id", ids).select("id");
    if (r.error || !r.data || !r.data.length) toast("Não salvou o ajuste para a equipe" + errHint(r.error), 3400);
    if (!r.error && r.data) r.data.forEach(x => { const l = st.logos.find(y => y.id === x.id); if (l) logoSaved(l, size, bottom); });
  }, 700);
}
function setLogos(list){
  st.logos = list;
  const curNew = !sessRestoring && logoServerSync();
  list.forEach(l => {
    if (logoImgs.has(l.id)) return;
    logoImgs.set(l.id, null);
    loadImageRetry(logoSrc(l)).then(im => { logoImgs.set(l.id, im); if (l.id === st.logoId) renderFormats(); draw(); drawArt(); if (typeof renderLayers === "function") renderLayers(); })
      .catch(() => logoImgs.delete(l.id));
  });
  if (st.logoId && !list.find(l => l.id === st.logoId)) st.logoId = null;
  if (st.logoTopId && !list.find(l => l.id === st.logoTopId)) st.logoTopId = null;
  if (!st.logoId && !st._logoTouched){
    const def = list.find(l => l.id === LS.get("lastLogo", null)) || list.find(l => l.id === st.cfg.defaultLogoId) || list[0];
    if (def){ st.logoId = def.id; applyLogoPos(); }
  } else if (curNew) applyLogoPos();
  renderLogoChips(); renderLogoLib(); draw();
  if (typeof renderArtLogoChips === "function"){ renderArtLogoChips(); renderLayers(); }
}


/* ---------- Logos em pastas ---------- */
const logoFolder = l => { const n = String(l.name || ""); const i = n.indexOf("/"); return i > 0 ? n.slice(0, i).trim() : "Geral"; };
const logoLabel = l => { const n = String(l.name || ""); const i = n.indexOf("/"); return i > 0 ? n.slice(i + 1).trim() : n; };
function logoFolders(){
  const m = new Map();
  st.logos.forEach(l => { const f = logoFolder(l); m.set(f, (m.get(f) || 0) + 1); });
  return [...m.entries()].sort((a, b) => a[0] === "Geral" ? -1 : b[0] === "Geral" ? 1 : a[0].localeCompare(b[0], "pt-BR"));
}
const NONE_SVG = '<svg width="44" height="44" aria-hidden="true"><circle cx="22" cy="22" r="16" fill="none" stroke="currentColor" stroke-width="2"/><path d="M11 33L33 11" stroke="currentColor" stroke-width="2"/></svg>';
const FOLDER_SVG = '<svg width="44" height="44" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 7a2 2 0 012-2h4l2 2.5h8a2 2 0 012 2V17a2 2 0 01-2 2H5a2 2 0 01-2-2z"/></svg>';
function logoPicker(box, get, set){
  if (!box) return;
  box.innerHTML = "";
  const folders = logoFolders(), cur = get(), curL = st.logos.find(l => l.id === cur);
  if (box.dataset.open === undefined && curL && folders.length > 1) box.dataset.open = logoFolder(curL);
  const open = folders.length > 1 ? (box.dataset.open || "") : (folders[0] ? folders[0][0] : "");
  const rerender = () => logoPicker(box, get, set);
  const chip = (html, label, pressed, fn, cls) => {
    const b = document.createElement("button"); b.className = "chip" + (cls ? " " + cls : ""); b.setAttribute("aria-pressed", !!pressed);
    b.innerHTML = html; const sp = document.createElement("span"); sp.textContent = label; b.appendChild(sp);
    b.addEventListener("click", fn); box.appendChild(b); return b;
  };
  if (!open){
    chip(NONE_SVG, "Sem logo", !cur, () => { set(null); rerender(); });
    folders.forEach(([f, n]) => chip(FOLDER_SVG, f + " (" + n + ")", curL && logoFolder(curL) === f, () => { box.dataset.open = f; rerender(); }, "folder"));
    return;
  }
  if (folders.length > 1) chip('<svg width="44" height="44" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M15 5l-7 7 7 7"/></svg>', "Pastas", false, () => { box.dataset.open = ""; rerender(); }, "back");
  else chip(NONE_SVG, "Sem logo", !cur, () => { set(null); rerender(); });
  st.logos.filter(l => logoFolder(l) === open).sort((a, b) => logoLabel(a).localeCompare(logoLabel(b), "pt-BR", { numeric: true }))
    .forEach(l => {
      const b = chip('<img alt="">', logoLabel(l), cur === l.id, () => { set(l.id); rerender(); });
      b.querySelector("img").src = logoSrc(l);
    });
}
function renderLogoChips(){
  $("#logoEmpty").hidden = st.logos.length > 0;
  logoPicker($("#logoChips"), () => st.logoId, id => { if (id !== st.logoId) logoMark(); st.logoId = id; st._logoTouched = true; setTimeout(renderFormats); LS.set("lastLogo", id || null); if (id) applyLogoPos(); draw(); saveSession(); });
  logoPicker($("#logoTopChips"), () => st.logoTopId, id => { if (id !== st.logoTopId) logoMark(); st.logoTopId = id; if (id) applyLogoTopPos(); syncTopSliders(); draw(); saveSession(); });
  $("#logoTopBox").hidden = !st.logoTopId;
  if (typeof syncLogoAll === "function" && $("#logoAllLbl")) syncLogoAll();
}
/* Marquinha no topo */
st.logoTopId = null; st.logoTopSize = 8; st.logoTopY = 3;
function syncTopSliders(){
  $("#logoTopSize").value = st.logoTopSize; $("#logoTopSizeV").textContent = st.logoTopSize + "%";
  $("#logoTopY").value = st.logoTopY; $("#logoTopYV").textContent = st.logoTopY + "%";
  $("#logoTopBox").hidden = !st.logoTopId;
}
function applyLogoTopPos(){
  const p = LS.get("logoPosTop", {})[st.logoTopId];
  if (p){ st.logoTopSize = p.size; st.logoTopY = p.top; }
  syncTopSliders();
}
function saveLogoTopPos(){
  if (!st.logoTopId) return;
  const all = LS.get("logoPosTop", {}); logoTargets(st.logoTopId).forEach(k => { all[k] = { size: st.logoTopSize, top: st.logoTopY }; }); LS.set("logoPosTop", all);
}
function drawTopLogo(ctx, W, H){
  const im = st.logoTopId && logoImgs.get(st.logoTopId);
  if (!im || !(im.naturalWidth || im.width)) return;
  const lw = W * st.logoTopSize / 100, lh = lw * (im.naturalHeight || im.height) / (im.naturalWidth || im.width);
  ctx.drawImage(im, (W - lw) / 2, H * st.logoTopY / 100, lw, lh);
}

/* Biblioteca: subir várias logos / pasta inteira */
async function uploadLogos(files, folder){
  files = [...files].filter(f => /^image\//.test(f.type) || /\.(png|webp|svg|jpe?g)$/i.test(f.name));
  if (!files.length) return toast("Nenhuma imagem encontrada");
  folder = (folder || "").replace(/\//g, "-").trim();
  let ok = 0, fail = 0;
  for (const f of files){
    toast("Enviando " + (ok + fail + 1) + " de " + files.length + "…", 8000);
    try{
      const base = f.name.replace(/\.[^.]+$/, "").replace(/\//g, "-");
      const name = folder ? folder + "/" + base : base;
      const ext = (f.name.split(".").pop() || "png").toLowerCase().replace(/[^a-z0-9]/g, "") || "png";
      const path = st.igreja.id + "/logos/" + uid() + Date.now().toString(36) + "." + ext;
      const up = await SB.storage.from(BUCKET).upload(path, f, { contentType: f.type || "image/png" });
      if (up.error) throw up.error;
      const ins = await SB.from("logos").insert({ name, path });
      if (ins.error){ await SB.storage.from(BUCKET).remove([path]); throw ins.error; }
      ok++;
    }catch(e){ fail++; }
  }
  await loadLogos();
  toast(ok + " logo(s) salvas" + (folder ? " na pasta " + folder : "") + (fail ? ". " + fail + " não foram." : ""), 3800);
}
$("#logoIn").addEventListener("change", async e => {
  const files = [...e.target.files]; e.target.value = ""; if (!files.length) return;
  await uploadLogos(files, $("#logoName").value.trim());
});
$("#logoDirIn").addEventListener("change", async e => {
  const files = [...e.target.files]; e.target.value = ""; if (!files.length) return;
  const rel = files[0].webkitRelativePath || "", dir = rel.split("/")[0];
  await uploadLogos(files, $("#logoName").value.trim() || dir);
});
async function renameFolder(from, to){
  const list = st.logos.filter(l => logoFolder(l) === from);
  let fail = 0;
  for (const l of list){
    const name = (to && to !== "Geral" ? to + "/" : "") + logoLabel(l);
    const r = await SB.from("logos").update({ name }).eq("id", l.id).select("id");
    if (r.error || !r.data.length) fail++;
  }
  await loadLogos();
  ["#logoChips", "#logoTopChips", "#artLogoChips"].forEach(id => { const b = $(id); if (b && b.dataset.open === from) b.dataset.open = to; });
  renderLogoChips(); renderArtLogoChips();
  toast(fail ? "Algumas logos não foram renomeadas" : "Pasta renomeada para " + to);
}
async function moveLogo(l, folder){
  const name = (folder && folder !== "Geral" ? folder + "/" : "") + logoLabel(l);
  const r = await SB.from("logos").update({ name }).eq("id", l.id).select("id");
  if (r.error || !r.data.length) return toast("Não deu para mover" + errHint(r.error));
  await loadLogos(); toast("Movida para " + (folder || "Geral"));
}
function renderLogoLib(){
  const box = $("#logoList"); box.innerHTML = "";
  const dl = $("#logoFolders"); if (dl){ dl.innerHTML = ""; logoFolders().forEach(([f]) => { const o = document.createElement("option"); o.value = f; dl.appendChild(o); }); }
  if (!st.logos.length){ box.innerHTML = '<div class="empty" style="margin-top:8px">Nenhuma logo salva ainda.</div>'; return; }
  const folders = logoFolders();
  folders.forEach(([f, n]) => {
    const d = document.createElement("details"); d.className = "lfold"; if (folders.length === 1) d.open = true;
    d.innerHTML = '<summary>' + FOLDER_SVG + '<b></b><span class="pill"></span><button class="btn small ren" type="button">✎ Renomear</button></summary><div class="lgrid"></div>';
    d.querySelector("b").textContent = f; d.querySelector(".pill").textContent = n;
    const ren = d.querySelector(".ren"); if (!st.isAdmin) ren.hidden = true;
    ren.addEventListener("click", ev => {
      ev.preventDefault(); ev.stopPropagation();
      const sum = d.querySelector("summary"), b = sum.querySelector("b");
      if (sum.querySelector("input")) return;
      const inp = document.createElement("input"); inp.className = "tin"; inp.value = f === "Geral" ? "" : f; inp.placeholder = "Nome da pasta";
      inp.style.cssText = "flex:1;min-width:0;padding:6px 10px";
      b.hidden = true; sum.insertBefore(inp, b); ren.textContent = "Salvar"; inp.focus(); inp.select();
      ["click","keydown","keyup"].forEach(t => inp.addEventListener(t, e2 => { e2.stopPropagation(); if (t === "keyup" && e2.key === " ") e2.preventDefault(); }));
      let done = false;
      const finish = async ok => {
        if (done) return; done = true;
        const to = inp.value.replace(/\//g, "-").trim();
        if (!ok || to === f || (!to && f === "Geral")){ renderLogoLib(); return; }
        await renameFolder(f, to || "Geral");
      };
      inp.addEventListener("keydown", e2 => { if (e2.key === "Enter"){ e2.preventDefault(); finish(true); } else if (e2.key === "Escape") finish(false); });
      ren.onclick = ev2 => { ev2.preventDefault(); ev2.stopPropagation(); finish(true); };
    }, { once: true });
    const g = d.querySelector(".lgrid");
    st.logos.filter(l => logoFolder(l) === f).sort((a, b) => logoLabel(a).localeCompare(logoLabel(b), "pt-BR", { numeric: true })).forEach(l => {
      const it = document.createElement("div"); it.className = "lcard";
      it.innerHTML = '<img alt=""><div class="nm"></div><div class="row"><button class="btn small" data-a="def"></button><select class="mv" aria-label="Mover para pasta"></select><button class="btn small" data-a="del">Apagar</button></div>';
      it.querySelector("img").src = logoSrc(l); it.querySelector(".nm").textContent = logoLabel(l);
      const isDef = st.cfg.defaultLogoId === l.id;
      const db = it.querySelector('[data-a="def"]'); db.textContent = isDef ? "★ Padrão" : "Padrão"; db.disabled = isDef;
      db.addEventListener("click", () => { st.cfg.defaultLogoId = l.id; saveCfg("default_logo_id"); renderLogoLib(); toast("Logo padrão definida"); });
      const mv = it.querySelector(".mv");
      mv.innerHTML = '<option value="">Mover…</option>' + folders.filter(([x]) => x !== f).map(([x]) => '<option></option>').join("") + '<option value="__nova">Nova pasta…</option>';
      [...mv.options].slice(1, -1).forEach((o, k) => { const x = folders.filter(([y]) => y !== f)[k][0]; o.value = x; o.textContent = x; });
      mv.addEventListener("change", async () => {
        let to = mv.value; if (!to) return;
        if (to === "__nova"){ to = (prompt("Nome da nova pasta (ex.: Caleb)") || "").trim(); if (!to){ mv.value = ""; return; } }
        await moveLogo(l, to);
      });
      const del = it.querySelector('[data-a="del"]');
      del.addEventListener("click", async () => {
        if (!del.dataset.arm){ del.dataset.arm = 1; del.textContent = "Confirmar"; setTimeout(() => { delete del.dataset.arm; del.textContent = "Apagar"; }, 3000); return; }
        await deleteLogo(l);
      });
      if (!st.isAdmin){ db.hidden = true; del.hidden = true; mv.hidden = true; }
      g.appendChild(it);
    });
    box.appendChild(d);
  });
}

async function deleteLogo(l){
  try{
    const r = await SB.from("logos").delete().eq("id", l.id);
    if (r.error) throw r.error;
    if (l.path) await SB.storage.from(BUCKET).remove([l.path]);
    logoImgs.delete(l.id); await loadLogos();
    toast("Logo apagada");
  }catch(e){ toast("Não deu para apagar a logo"); }
}

/* ---------- Library: foto da igreja, salvos e predefinições ---------- */
// grava só o campo que mudou: antes, trocar a logo padrão com a internet ruim apagava a foto da igreja de todos
async function saveCfg(campo){
  const v = campo === "bg_path" ? st.cfg.bgAssetId : st.cfg.defaultLogoId;
  const r = await SB.from("config").upsert({ igreja_id: st.igreja.id, [campo]: v || null }, { onConflict: "igreja_id" });
  if (r.error){ toast("Não deu para salvar" + errHint(r.error), 3800); return false; }
  return true;
}
function applyCfg(){
  const src = st.cfg.bgAssetId ? pub(st.cfg.bgAssetId) : null;
  const prev = $("#bgPrev");
  if (src){
    prev.src = src; prev.hidden = false;
    if (art.bgSrc !== src && !art.bgToday){
      art.bgSrc = src; art.bgFail = false;
      loadImageRetry(src, () => art.bgSrc === src && !art.bgToday)
        .then(i => { if (art.bgToday || art.bgSrc !== src) return; art.bg = i; art.bgFail = false; renderLayers(); drawArt(); bgNote(); })
        .catch(() => { if (art.bgSrc === src){ art.bgSrc = null; art.bgFail = true; bgNote(); } });
    }
  } else prev.hidden = true;
  bgNote(); drawArt(); renderHome();
}
function bgNote(){
  const src = st.cfg.bgAssetId;
  $("#artBgNote").textContent = art.bgFail && !art.bg ? "A foto da igreja não carregou. Verifique a internet: ela volta sozinha quando o sinal voltar."
    : src || art.bgToday ? "" : "Suba a foto da igreja em Biblioteca para ela aparecer ao fundo.";
}
window.addEventListener("online", () => { if (st.igreja) applyCfg(); if (st.logos.length) setLogos(st.logos); });
$("#bgIn").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try{
    const c = await fileToWork(f), s = Math.min(1, 1600 / Math.max(c.width, c.height)), d = document.createElement("canvas");
    d.width = Math.round(c.width * s); d.height = Math.round(c.height * s); d.getContext("2d").drawImage(c, 0, 0, d.width, d.height);
    const blob = await new Promise(r => d.toBlob(r, "image/jpeg", .88));
    const old = st.cfg.bgAssetId, path = st.igreja.id + "/igreja/" + uid() + Date.now().toString(36) + ".jpg";
    const up = await SB.storage.from(BUCKET).upload(path, blob, { contentType: "image/jpeg" });
    if (up.error) throw up.error;
    st.cfg.bgAssetId = path;
    if (!(await saveCfg("bg_path"))){ st.cfg.bgAssetId = old; return; }
    if (old) SB.storage.from(BUCKET).remove([old]);
    art.bgToday = false; art.bgSrc = null; sessDel("__igreja__"); applyCfg(); toast("Foto da igreja salva");
  }catch(err){ toast("Não deu para salvar a foto" + errHint(err), 3800); }
});

function canDelete(it){ return st.isAdmin || (st.me && it.created_by === st.me.id); }
function armButton(b, label, fn){
  b.addEventListener("click", async () => {
    if (!b.dataset.arm){ b.dataset.arm = 1; b.textContent = "Confirmar"; setTimeout(() => { delete b.dataset.arm; b.textContent = label; }, 3000); return; }
    delete b.dataset.arm; b.textContent = label; await fn();
  });
}
function renderSimpleList(box, items, sub, del){
  box.innerHTML = "";
  if (!items.length){ box.innerHTML = '<div class="empty" style="margin-top:10px">Nada salvo ainda.</div>'; return; }
  items.forEach(it => {
    const d = document.createElement("div"); d.className = "libitem";
    d.innerHTML = '<div class="nm"><span></span><small class="muted" style="display:block;font-weight:500;white-space:pre-line"></small></div><button class="btn small">Apagar</button>';
    d.querySelector("span").textContent = it.name;
    d.querySelector("small").textContent = sub(it);
    const b = d.querySelector("button"); b.hidden = !canDelete(it);
    armButton(b, "Apagar", () => del(it));
    box.appendChild(d);
  });
}
async function delRow(table, it, after){
  const r = await SB.from(table).delete().eq("id", it.id).select();
  if (r.error || !r.data || !r.data.length) return toast("Só quem criou ou o administrador pode apagar", 3400);
  toast("Apagado"); after();
}

/* Endereços e horários */
st.addrs = []; st.hours = [];
async function loadSaved(){
  const [a, h] = await Promise.all([
    SB.from("enderecos").select("*").order("created_at"),
    SB.from("horarios").select("*").order("created_at")
  ]);
  if (!a.error) st.addrs = a.data;
  if (!h.error){
    const prog = h.data.filter(x => x.name === PROG_KEY);
    st.progRows = prog; st.hours = h.data.filter(x => x.name !== PROG_KEY);
    const last = prog[prog.length - 1];
    if (last){ try{ st.prog = normProg(JSON.parse(last.text)); }catch(e){} }
    renderProg(); applyDay(art.day, false);
  }
  renderSaved();
}
function renderSaved(){
  const fill = (box, items, field) => {
    box.innerHTML = "";
    if (!items.length){ box.innerHTML = '<p class="muted" style="grid-column:1/-1;margin:0">Nenhum salvo ainda.</p>'; return; }
    items.forEach(it => {
      const b = document.createElement("button"); b.className = "chip txt";
      b.setAttribute("aria-pressed", $(field).value.trim() === (it.text || "").trim());
      b.textContent = it.name;
      b.addEventListener("click", () => { $(field).value = it.text; $(field).dataset.touched = 1; renderSaved(); drawArt(); });
      box.appendChild(b);
    });
  };
  const dl = $("#addrOpts"); if (dl){ dl.innerHTML = ""; st.addrs.forEach(a => { const o = document.createElement("option"); o.value = a.text; dl.appendChild(o); }); }
  renderSimpleList($("#addrList"), st.addrs, it => it.text, it => delRow("enderecos", it, loadSaved));
  renderSimpleList($("#hoursList"), st.hours, it => it.text, it => delRow("horarios", it, loadSaved));
  drawArt();
}
async function saveSaved(table, nameEl, text, clearEl){
  const name = nameEl.value.trim();
  if (!text.trim()) return toast("Escreva o texto antes de salvar");
  if (!name) return toast("Dê um nome (ex.: Sede, Domingo)");
  const r = await SB.from(table).insert({ name, text: text.trim() });
  if (r.error) return toast("Não deu para salvar" + errHint(r.error), 3600);
  nameEl.value = ""; if (clearEl) clearEl.value = "";
  await loadSaved(); toast("Salvo para toda a equipe");
}
$("#libAddrAdd").addEventListener("click", () => saveSaved("enderecos", $("#libAddrName"), $("#libAddrText").value, $("#libAddrText")));
$("#libHoursAdd").addEventListener("click", () => saveSaved("horarios", $("#libHoursName"), $("#libHoursText").value, $("#libHoursText")));

/* Predefinições de edição */
st.presets = [];
async function loadPresets(){
  const r = await SB.from("presets").select("id,name,adj,created_by,created_at").order("created_at");
  if (!r.error){ st.presets = r.data; renderPresets(); }
}
function renderPresets(){
  const c = $("#presetChips"); c.innerHTML = "";
  if (!st.presets.length) c.innerHTML = '<p class="muted" style="grid-column:1/-1;margin:0">Nenhuma ainda. Ajuste uma foto e salve no fim desta aba.</p>';
  st.presets.forEach(p => {
    const b = document.createElement("button"); b.className = "chip txt";
    b.innerHTML = '<svg class="i"><use href="#i-sl"/></svg><span></span>'; b.querySelector("span").textContent = p.name;
    b.addEventListener("click", () => {
      const ph = curPhoto(); if (!ph) return toast("Toque num espaço com foto primeiro");
      ph.adj = Object.assign(defaultAdj(), JSON.parse(JSON.stringify(p.adj || {})));
      syncAdjUI(); draw(); toast("Aplicado: " + p.name);
    });
    c.appendChild(b);
  });
  renderSimpleList($("#presetList"), st.presets, () => "", it => delRow("presets", it, loadPresets));
}
$("#presetSave").addEventListener("click", async () => {
  const ph = curPhoto(); if (!ph) return toast("Toque num espaço com foto primeiro");
  const name = $("#presetName").value.trim(); if (!name) return toast("Dê um nome à predefinição");
  const r = await SB.from("presets").insert({ name, adj: ph.adj });
  if (r.error) return toast("Não deu para salvar" + errHint(r.error), 3600);
  $("#presetName").value = ""; await loadPresets(); toast("Predefinição salva para toda a equipe");
});

/* ---------- Importar presets do Lightroom (.xmp, .lrtemplate, .dng) ---------- */
function lrParse(raw, fileName){
  let txt = String(raw);
  const all = {};
  let m, re;
  re = /\bcrs:(\w+)\s*=\s*"([^"]*)"/g; while ((m = re.exec(txt))) if (!(m[1] in all)) all[m[1]] = m[2];
  re = /<crs:(\w+)>\s*([^<\s][^<]*?)\s*<\/crs:\1>/g; while ((m = re.exec(txt))) if (!(m[1] in all)) all[m[1]] = m[2];
  if (!Object.keys(all).length){ re = /\b(\w+)\s*=\s*(-?\d+(?:\.\d+)?)\s*[,}\n\r]/g; while ((m = re.exec(txt))) if (!(m[1] in all)) all[m[1]] = m[2]; }
  const num = (...ks) => { for (const k of ks){ if (k in all){ const v = parseFloat(String(all[k]).replace(",", ".")); if (!isNaN(v)) return v; } } return null; };
  const adj = defaultAdj(); let got = 0;
  const put = (key, v, mn, mx, step) => { if (v == null) return; adj[key] = +clamp(Math.round(v / step) * step, mn, mx).toFixed(2); got++; };
  put("exposure", num("Exposure2012", "Exposure"), -2, 2, .05);
  put("contrast", num("Contrast2012", "Contrast"), -100, 100, 1);
  put("highlights", num("Highlights2012", "Highlights"), -100, 100, 1);
  put("shadows", num("Shadows2012", "Shadows"), -100, 100, 1);
  put("whites", num("Whites2012", "Whites"), -100, 100, 1);
  put("blacks", num("Blacks2012", "Blacks"), -100, 100, 1);
  put("clarity", num("Clarity2012", "Clarity"), -100, 100, 1);
  put("vibrance", num("Vibrance"), -100, 100, 1);
  put("saturation", num("Saturation"), -100, 100, 1);
  let tp = num("Temperature"); if (tp != null) put("temperature", Math.abs(tp) > 100 ? (tp - 5500) / 45 : tp, -100, 100, 1);
  let tn = num("Tint"); if (tn != null) put("tint", tn * .67, -100, 100, 1);
  // curva de tons (principal)
  let cv = null;
  m = txt.match(/<crs:ToneCurvePV2012>([\s\S]*?)<\/crs:ToneCurvePV2012>/);
  if (m){ const nums = [...m[1].matchAll(/<rdf:li>\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*<\/rdf:li>/g)].map(x => [+x[1], +x[2]]); if (nums.length >= 2) cv = nums; }
  if (!cv){ m = txt.match(/ToneCurvePV2012\s*=\s*\{([^}]*)\}/); if (m){ const n = (m[1].match(/-?\d+(?:\.\d+)?/g) || []).map(Number), pr = []; for (let i = 0; i + 1 < n.length; i += 2) pr.push([n[i], n[i + 1]]); if (pr.length >= 2) cv = pr; } }
  if (cv){
    const pts = cv.map(q => [clamp(q[0] / 255), clamp(q[1] / 255)]).sort((a, b) => a[0] - b[0]).filter((q, i, a) => !i || q[0] - a[i - 1][0] > .01);
    const lin = pts.length === 2 && pts[0][1] === 0 && pts[1][1] === 1;
    if (pts.length >= 2 && !lin){ adj.curve = pts; got++; }
  }
  // o que o app ainda não tem
  const nz = k => { const v = num(k); return v != null && v !== 0; };
  const lost = [];
  const anyKey = rx => Object.keys(all).some(k => rx.test(k) && nz(k));
  if (anyKey(/^(Hue|Saturation|Luminance)Adjustment/)) lost.push("cores por canal (HSL)");
  if (anyKey(/^(ColorGrade|SplitTone)/)) lost.push("Color Grading");
  if (nz("Dehaze")) lost.push("Remover neblina");
  if (nz("Texture")) lost.push("Textura");
  if (nz("GrainAmount")) lost.push("Granulado");
  if (nz("PostCropVignetteAmount")) lost.push("Vinheta");
  if (/ToneCurvePV2012(Red|Green|Blue)/.test(txt) && /<rdf:li>/.test((txt.match(/<crs:ToneCurvePV2012(Red|Green|Blue)>[\s\S]*?<\/crs:ToneCurvePV2012\1>/) || [""])[0])) lost.push("curvas por cor");
  let name = "";
  m = txt.match(/<crs:Name>\s*<rdf:Alt>\s*<rdf:li[^>]*>([^<]*)</); if (m) name = m[1].trim();
  if (!name){ m = txt.match(/\btitle\s*=\s*"([^"]*)"/); if (m) name = m[1].trim(); }
  if (!name) name = String(fileName || "Preset").replace(/\.[^.]+$/, "");
  return { name, adj, got, lost };
}
async function lrReadFile(f){
  if (/\.dng$/i.test(f.name)){
    const t = new TextDecoder("latin1").decode(new Uint8Array(await f.arrayBuffer()));
    const a = t.indexOf("<x:xmpmeta"), b = t.indexOf("</x:xmpmeta>");
    return a >= 0 && b > a ? t.slice(a, b + 12) : "";
  }
  return await f.text();
}
$("#lrBtn").addEventListener("click", () => $("#lrIn").click());
$("#lrIn").addEventListener("change", async e => {
  const files = [...e.target.files]; e.target.value = "";
  if (!files.length) return;
  const info = $("#lrInfo"), ok = [], bad = [], lostAll = new Set();
  for (const f of files){
    try{
      const r = lrParse(await lrReadFile(f), f.name);
      if (!r.got){ bad.push(f.name); continue; }
      const ins = await SB.from("presets").insert({ name: r.name, adj: r.adj });
      if (ins.error){ bad.push(f.name); continue; }
      ok.push(r.name); r.lost.forEach(x => lostAll.add(x));
    }catch(err){ bad.push(f.name); }
  }
  await loadPresets();
  let msg = ok.length ? "Importado" + (ok.length > 1 ? "s" : "") + ": " + ok.join(", ") + ". Toque no nome lá em cima para aplicar na foto." : "Nenhum preset foi importado.";
  if (lostAll.size) msg += " O app ainda não tem: " + [...lostAll].join(", ") + " (esses ajustes foram ignorados).";
  if (bad.length) msg += " Não consegui ler: " + bad.join(", ") + ".";
  info.textContent = msg; toast(ok.length ? ok.length + " preset(s) importado(s)" : "Não deu para importar", 3200);
});

/* ---------- Library: custom layouts ---------- */
let lyRows = [{ h: 1, cols: 1 }, { h: 1, cols: 2 }];
function renderLyEditor(){
  const box = $("#lyRows"); box.innerHTML = "";
  lyRows.forEach((r, i) => {
    const d = document.createElement("div"); d.className = "r";
    d.innerHTML = '<span style="font-weight:700;width:58px">Faixa ' + (i + 1) + '</span>' +
      '<label>Fotos <select data-k="cols"><option>1</option><option>2</option><option>3</option><option>4</option></select></label>' +
      '<label>Altura <select data-k="h"><option value="1">Normal</option><option value="1.5">Maior</option><option value="2">Dobro</option><option value="0.5">Menor</option></select></label>' +
      '<button class="btn small" style="margin-left:auto" aria-label="Remover faixa">Remover</button>';
    d.querySelector('[data-k="cols"]').value = String(r.cols);
    d.querySelector('[data-k="h"]').value = String(r.h);
    d.querySelectorAll("select").forEach(s => s.addEventListener("change", () => { r[s.dataset.k] = +s.value; renderLyEditor(); }));
    d.querySelector("button").addEventListener("click", () => { if (lyRows.length > 1){ lyRows.splice(i, 1); renderLyEditor(); } });
    box.appendChild(d);
  });
  $("#lyPrev").innerHTML = layoutSVG({ rows: lyRows }, 48, 60);
}
$("#lyAdd").addEventListener("click", () => { if (lyRows.length < 5){ lyRows.push({ h: 1, cols: 1 }); renderLyEditor(); } });
$("#lySave").addEventListener("click", async () => {
  const name = $("#lyName").value.trim(); if (!name) return toast("Dê um nome ao modelo");
  const r = await SB.from("layouts").insert({ name, faixas: lyRows.map(r => ({ h: r.h, cols: r.cols })) });
  if (r.error) return toast("Não deu para salvar o modelo" + errHint(r.error), 3800);
  await loadLayouts(); $("#lyName").value = ""; toast("Modelo salvo: " + name);
});
function setLayouts(list){
  if (st._wantLayout && list.find(l => l.id === st._wantLayout)){ st.layoutId = st._wantLayout; st._wantLayout = null; }
  st.customLayouts = list.slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  if (!allLayouts().find(l => l.id === st.layoutId)) st.layoutId = "b2";
  renderLayoutChips(); renderLyList(); draw();
}
function renderLyList(){
  const box = $("#lyList"); box.innerHTML = "";
  if (!st.customLayouts.length){ box.innerHTML = '<div class="empty">Nenhum modelo criado ainda. Os 6 modelos padrão já estão na Montagem.</div>'; return; }
  st.customLayouts.forEach(l => {
    const it = document.createElement("div"); it.className = "libitem";
    it.innerHTML = layoutSVG(l, 36, 45) + '<div class="nm"></div><button class="btn small">Apagar</button>';
    it.querySelector(".nm").textContent = l.name;
    const del = it.querySelector("button");
    del.addEventListener("click", async () => {
      if (!del.dataset.arm){ del.dataset.arm = 1; del.textContent = "Confirmar"; setTimeout(() => { delete del.dataset.arm; del.textContent = "Apagar"; }, 3000); return; }
      const r = await SB.from("layouts").delete().eq("id", l.id).select();
      if (r.error || !r.data || !r.data.length) return toast("Só quem criou o modelo ou o administrador pode apagar", 3600);
      await loadLayouts(); toast("Modelo apagado");
    });
    box.appendChild(it);
  });
}

/* ---------- Arte do dia ---------- */
const ART_FMTS = [
  { id: "45", name: "4:5 Feed", w: 1080, h: 1350 },
  { id: "34", name: "3:4", w: 1080, h: 1440 },
  { id: "11", name: "1:1", w: 1080, h: 1080 },
  { id: "916", name: "9:16 Story", w: 1080, h: 1920 },
  { id: "169", name: "16:9", w: 1920, h: 1080 },
];
const DIAS_CURTOS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const PROG_KEY = "__programacao__";
const TX_DEF = { txt: 58, addrTxt: 34, y: 5, xOff: 0, ax: 0, ay: 0 };
const artPref = LS.get("artPref", {});
const art = { img: null, bg: null, bgSrc: null, bgToday: false,
  fmt: ART_FMTS.find(f => f.id === artPref.fmt) || ART_FMTS[0], zoom: 1, ox: 0, oy: 0,
  church: artPref.church || "misturar", chOp: artPref.chOp ?? 35, chH: artPref.chH ?? 42,
  cf: Object.assign({ z: 1, x: 0, y: 0 }, artPref.cf || {}),
  logoId: artPref.logoId || null, lg: Object.assign({ s: 11, x: .5, y: 2 }, artPref.lg || {}),
  upper: artPref.upper ?? true, txt: artPref.txt ?? TX_DEF.txt, addrTxt: artPref.addrTxt ?? TX_DEF.addrTxt,
  y: artPref.y ?? TX_DEF.y, xOff: artPref.xOff ?? 0, by: artPref.by ?? 0, ax: artPref.ax ?? 0, ay: artPref.ay ?? 0, noHours: false, shade: artPref.shade ?? 45,
  day: new Date().getDay(), extra: null, layer: "arte", mask: null, maskDirty: false, undo: [], brush: 50 };
function saveArtPref(){ if (artEd()) return; LS.set("artPref", { fmt: art.fmt.id, church: art.church, chOp: art.chOp, chH: art.chH, cf: art.cf, logoId: art.logoId, lg: art.lg, upper: art.upper, txt: art.txt, addrTxt: art.addrTxt, y: art.y, xOff: art.xOff, by: art.by, ax: art.ax, ay: art.ay, shade: art.shade }); }
st.prog = { dias: Array.from({ length: 7 }, () => ({ h: "", a: "" })), extras: [] };
function normProg(p){
  const dias = Array.isArray(p) ? p : (p && p.dias) || [];
  return {
    dias: Array.from({ length: 7 }, (_, i) => ({ h: String((dias[i] && dias[i].h) || ""), a: String((dias[i] && dias[i].a) || "") })),
    extras: ((p && p.extras) || []).map(e => ({ id: e.id || uid(), n: String(e.n || ""), d: e.d == null ? -1 : +e.d, h: String(e.h || ""), a: String(e.a || "") }))
  };
}

/* chips e formatos */
function renderArtFmts(){
  const box = $("#artFmtChips"); box.innerHTML = "";
  ART_FMTS.forEach(f => {
    const b = document.createElement("button"); b.className = "chip"; b.setAttribute("aria-pressed", f === art.fmt);
    const w = f.w > f.h ? 40 : Math.round(40 * f.w / f.h), h = f.w > f.h ? Math.round(40 * f.h / f.w) : 40;
    b.innerHTML = '<svg width="40" height="40" aria-hidden="true"><rect x="' + (40 - w) / 2 + '" y="' + (40 - h) / 2 + '" width="' + w + '" height="' + h + '" rx="3" fill="currentColor" opacity=".55"/></svg>' + f.name;
    b.addEventListener("click", () => { art.fmt = f; art.zoom = 1; art.ox = 0; art.oy = 0; saveArtPref(); renderArtFmts(); drawArt(); });
    box.appendChild(b);
  });
}
function syncArtSliders(){
  const set = (id, v, f) => { $("#" + id).value = v; $("#" + id + "V").textContent = f(v); };
  set("chOp", art.chOp, v => v + "%"); set("chH", art.chH, v => v + "%"); set("txtSize", Math.round(art.txt), v => v);
  set("addrSize", Math.round(art.addrTxt), v => v); set("shadeOp", art.shade, v => v + "%"); set("brush", art.brush, v => v);
}
function renderArtChips(){
  chipGroup($("#churchMode"), [["misturar", "Misturada"], ["suave", "Suave"], ["nao", "Sem igreja"]], () => art.church, v => { art.church = v; art.flat = false; saveArtPref(); renderLayers(); }, drawArt);
  chipGroup($("#txtCase"), [[true, "MAIÚSCULAS"], [false, "Como digitado"]], () => art.upper, v => { art.upper = v; saveArtPref(); }, drawArt);
  syncArtSliders(); renderLayers();
}
const LAYERS = [["arte", "Arte"], ["igreja", "Igreja"], ["texto", "Texto"], ["endereco", "Endereço"], ["logo", "Logo"], ["apagar", "Apagar"]];
const LAYER_HINT = {
  arte: "Arraste para enquadrar. Dois dedos para zoom.",
  igreja: "Arraste a igreja para qualquer lugar, até embaixo. Dois dedos para zoom.",
  texto: "Arraste o texto. Dois dedos para aumentar ou diminuir.",
  endereco: "Arraste só o endereço para onde quiser. Dois dedos para aumentar ou diminuir.",
  logo: "Arraste a logo. Dois dedos para aumentar ou diminuir.",
  apagar: "Pinte o que quer sumir. Melhor em coisas pequenas sobre fundo simples."
};
function renderLayers(){
  const box = $("#artLayers"); box.innerHTML = "";
  LAYERS.forEach(([v, n]) => {
    const b = document.createElement("button"); b.textContent = n; b.setAttribute("aria-pressed", art.layer === v);
    if (v === "igreja" && (art.church === "nao" || !art.bg)) b.disabled = true;
    if (v === "logo" && !artLogo()) b.disabled = true;
    b.addEventListener("click", () => { art.layer = v; if (art.pick){ art.pick = false; syncFront(); } renderLayers(); drawArt(); });
    box.appendChild(b);
  });
  if (art.layer === "igreja" && (art.church === "nao" || !art.bg)) art.layer = "arte";
  if (art.layer === "logo" && !artLogo()) art.layer = "arte";
  $("#eraseBar").hidden = art.layer !== "apagar";
  $("#artHint").textContent = LAYER_HINT[art.layer];
}

/* dias e programação */
function renderDays(){
  const box = $("#dayChips"); box.innerHTML = ""; const today = new Date().getDay();
  DIAS_CURTOS.forEach((d, i) => {
    const b = document.createElement("button"); b.textContent = d; b.setAttribute("aria-pressed", i === art.day && !art.extra);
    if (i === today) b.className = "today";
    b.addEventListener("click", () => applyDay(i, true));
    box.appendChild(b);
  });
  const ex = $("#extraChips"); ex.innerHTML = "";
  st.prog.extras.filter(e => e.d === -1 || e.d === art.day).forEach(e => {
    const b = document.createElement("button"); b.className = "chip txt"; b.setAttribute("aria-pressed", art.extra === e.id);
    b.textContent = e.n || "Evento";
    b.addEventListener("click", () => applyExtra(e));
    ex.appendChild(b);
  });
  ex.hidden = !ex.children.length;
}
function fillFields(h, a, force){
  const hEl = $("#artHours"), aEl = $("#artAddr");
  if (force || !hEl.dataset.touched){ hEl.value = h; delete hEl.dataset.touched; }
  if (force || !aEl.dataset.touched){ aEl.value = a; delete aEl.dataset.touched; }
  drawArt();
}
function applyDay(i, force){
  art.day = i; art.extra = null; renderDays();
  const p = st.prog.dias[i] || { h: "", a: "" };
  fillFields(p.h, p.a, force);
}
function applyExtra(e){
  art.extra = e.id; renderDays();
  fillFields(e.h, e.a || (st.prog.dias[art.day] || {}).a || "", true);
}
function renderProg(){
  const box = $("#progRows"); if (!box) return; box.innerHTML = "";
  st.prog.dias.forEach((p, i) => {
    const r = document.createElement("div"); r.className = "prow";
    r.innerHTML = '<b></b><input data-k="h" placeholder="Ex.: Especialmente às 19h30"><input data-k="a" list="addrOpts" placeholder="Endereço"><button class="btn small cp" title="Copiar como evento extra">Copiar</button>';
    r.querySelector("b").textContent = DIAS_CURTOS[i];
    r.querySelectorAll("input").forEach(inp => { inp.value = p[inp.dataset.k]; inp.addEventListener("input", () => { p[inp.dataset.k] = inp.value; if (i === art.day && !art.extra) fillFields(p.h, p.a, true); }); });
    r.querySelector(".cp").addEventListener("click", () => {
      st.prog.extras.push({ id: uid(), n: DIAS_CURTOS[i] + " (cópia)", d: i, h: p.h, a: p.a });
      renderExtras(); renderDays(); toast("Copiado para Cultos e eventos extras. Mude o nome e o horário lá.", 3400);
    });
    box.appendChild(r);
  });
  if (!$("#addrOpts")){ const dl = document.createElement("datalist"); dl.id = "addrOpts"; document.body.appendChild(dl); }
  renderExtras();
}
function renderExtras(){
  const box = $("#extraRows"); if (!box) return; box.innerHTML = "";
  if (!st.prog.extras.length){ box.innerHTML = '<p class="muted" style="margin:0">Nenhum evento extra ainda.</p>'; return; }
  st.prog.extras.forEach((e, idx) => {
    const r = document.createElement("div"); r.className = "erow";
    r.innerHTML = '<div class="row"><input data-k="n" placeholder="Nome (ex.: Encontro jovem)" style="flex:1;min-width:120px"><select data-k="d"><option value="-1">Qualquer dia</option>' +
      DIAS_CURTOS.map((d, i) => '<option value="' + i + '">' + d + "</option>").join("") + '</select><button class="btn small" data-x>Remover</button></div>' +
      '<input data-k="h" placeholder="Destaque (ex.: Encontro jovem às 19h30)"><input data-k="a" list="addrOpts" placeholder="Endereço (vazio = o do dia)">';
    r.querySelectorAll("[data-k]").forEach(el => {
      el.value = String(e[el.dataset.k]);
      el.addEventListener(el.tagName === "SELECT" ? "change" : "input", () => {
        e[el.dataset.k] = el.dataset.k === "d" ? +el.value : el.value;
        renderDays(); if (art.extra === e.id) applyExtra(e);
      });
    });
    r.querySelector("[data-x]").addEventListener("click", () => { st.prog.extras.splice(idx, 1); if (art.extra === e.id) applyDay(art.day, true); renderExtras(); renderDays(); });
    box.appendChild(r);
  });
}
$("#extraAdd").addEventListener("click", () => { st.prog.extras.push({ id: uid(), n: "", d: art.day, h: "", a: "" }); renderExtras(); renderDays(); });
$("#progSameAddr").addEventListener("click", () => {
  const first = st.prog.dias.find(p => p.a.trim()); if (!first) return toast("Escreva o endereço em pelo menos um dia");
  st.prog.dias.forEach(p => { if (!p.a.trim()) p.a = first.a; }); renderProg(); if (!art.extra) applyDay(art.day, true); toast("Endereço copiado para os dias vazios");
});
$("#progSave").addEventListener("click", async () => {
  if (!SB || !st.me) return toast("Entre na sua conta primeiro");
  const btn = $("#progSave"); btn.disabled = true;
  try{
    const old = (st.progRows || []).slice();
    const r = await SB.from("horarios").insert({ name: PROG_KEY, text: JSON.stringify(st.prog) }).select("id");
    if (r.error) throw r.error;
    for (const o of old){ await SB.from("horarios").delete().eq("id", o.id); }
    toast("Programação salva para toda a equipe");
    await loadSaved();
  }catch(e){ toast("Não deu para salvar" + errHint(e), 3600); }
  finally{ btn.disabled = false; }
});

/* arquivos */
function resetMask(){ art.mask = null; art.maskDirty = false; }
$("#artIn").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try{ const im = await fileToWork(f); if (artEd()) endArtEdit(); art.flat = false; art.img = im; art.zoom = 1; art.ox = 0; art.oy = 0; art.undo = []; art.foff = []; art.fmask = null; resetMask(); drawArt(); sessSaveArt(); }
  catch(err){ toast("Não deu para abrir a arte"); }
});
async function artFromBlob(b){ try{ const im = await fileToWork(new File([b], "arte.png", { type: b.type || "image/png" })); if (artEd()) endArtEdit(); art.flat = false; art.img = im; art.zoom = 1; art.ox = 0; art.oy = 0; art.undo = []; art.foff = []; art.fmask = null; resetMask(); drawArt(); sessSaveArt(); toast("Arte colada", 1800); }catch(err){ toast("Não deu para abrir a arte"); } }
$("#artPaste").addEventListener("click", async () => {
  try{
    const items = await navigator.clipboard.read();
    for (const it of items){ const t = it.types.find(x => /^image\//.test(x)); if (t){ return artFromBlob(await it.getType(t)); } }
    toast("Não achei imagem copiada. Copie a arte na galeria primeiro.", 3200);
  }catch(err){ toast("O celular não deixou colar. Libere a colagem ou use Escolher arte.", 3600); }
});
document.addEventListener("paste", e => { const f = [...(e.clipboardData ? e.clipboardData.files : [])].find(x => /^image\//.test(x.type)); if (f && !/INPUT|TEXTAREA/.test((e.target.tagName || ""))) artFromBlob(f); });
$("#artBgIn").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try{ art.bg = await fileToWork(f); art.bgToday = true; art.bgFail = false; canvasBlob(art.bg).then(b => b && sessPut({ id: "__igreja__", name: "igreja", blob: b, order: -2, dia: dayKey(Date.now()) })); if (art.church === "nao"){ art.church = "misturar"; } renderArtChips(); applyCfg(); }catch(err){ toast("Não deu para abrir a foto"); }
});
[["chOp", "chOp", "%"], ["chH", "chH", "%"], ["txtSize", "txt", ""], ["addrSize", "addrTxt", ""], ["shadeOp", "shade", "%"]].forEach(([id, k, u]) =>
  bindRange(id, v => v + u, v => { art[k] = v; saveArtPref(); drawArt(); }));
bindRange("brush", v => v, v => { art.brush = v; });
bindRange("artLogoSize", v => v + "%", v => { art.lg.s = v; saveArtPref(); drawArt(); });
$("#artLogoReset").addEventListener("click", () => { art.lg = { s: art.lg.s, x: .5, y: 2 }; saveArtPref(); drawArt(); });
$("#chReset").addEventListener("click", () => { art.cf = { z: 1, x: 0, y: 0 }; art.by = 0; saveArtPref(); drawArt(); });
$("#artNoH").addEventListener("change", e => { art.noHours = e.target.checked; drawArt(); });
$("#txReset").addEventListener("click", () => { Object.assign(art, TX_DEF); saveArtPref(); syncArtSliders(); drawArt(); });
["artAddr", "artHours"].forEach(id => $("#" + id).addEventListener("input", e => { e.target.dataset.touched = 1; art.flat = false; drawArt(); }));

/* geometria */
function artXf(){
  const W = art.fmt.w, H = art.fmt.h, img = art.img;
  const sc = Math.max(W / img.width, H / img.height) * art.zoom;
  const dw = img.width * sc, dh = img.height * sc;
  return { sc, x: -(dw - W) * (art.ox + 1) / 2, y: -(dh - H) * (art.oy + 1) / 2 };
}
function chBandH(){ return Math.round(art.fmt.h * art.chH / 100); }

/* gestos no canvas */
(() => {
  const cv = $("#artPv"), pts = new Map(); let g = null;
  const toC = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height }; };
  const pan = (slot, cell, img, dx, dy) => {
    const sc = Math.max(cell.w / img.width, cell.h / img.height) * slot.zoom;
    const sx = img.width * sc - cell.w, sy = img.height * sc - cell.h;
    if (sx > 1) slot.ox = clamp(slot.ox - 2 * dx / sx, -1, 1);
    if (sy > 1) slot.oy = clamp(slot.oy - 2 * dy / sy, -1, 1);
  };
  const paint = (a, b) => {
    if (!art.img) return;
    if (!art.mask){ art.mask = document.createElement("canvas"); art.mask.width = art.img.width; art.mask.height = art.img.height; }
    const t = artXf(), m = art.mask.getContext("2d");
    m.strokeStyle = m.fillStyle = "#fff"; m.lineCap = m.lineJoin = "round"; m.lineWidth = art.brush / t.sc;
    m.beginPath(); m.moveTo((a.x - t.x) / t.sc, (a.y - t.y) / t.sc); m.lineTo((b.x - t.x) / t.sc, (b.y - t.y) / t.sc); m.stroke();
    art.maskDirty = true;
  };
  cv.addEventListener("pointerdown", e => {
    const p = toC(e); if (art.pick && art.img){ e.preventDefault(); try{ cv.setPointerCapture(e.pointerId); }catch(_){} return frDown(p, e.pointerId); } pts.set(e.pointerId, p);
    try{ cv.setPointerCapture(e.pointerId); }catch(_){}
    if (pts.size === 1){ g = { last: p, dist: 0 }; if (art.layer === "apagar"){ paint(p, p); drawArt(); } }
    else if (pts.size === 2 && g){
      const [a, b] = [...pts.values()]; g.dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      g.z0 = art.layer === "endereco" ? art.addrTxt : art.layer === "igreja" ? art.cf.z : art.layer === "logo" ? art.lg.s : art.layer === "texto" ? [art.txt, art.addrTxt] : art.zoom;
    }
  });
  cv.addEventListener("pointermove", e => {
    if (art.pick) return frMove(toC(e), e.pointerId);
    if (!pts.has(e.pointerId) || !g) return;
    const p = toC(e); pts.set(e.pointerId, p);
    if (pts.size >= 2 && g.dist){
      if (art.layer === "apagar") return;
      const [a, b] = [...pts.values()], r = Math.hypot(a.x - b.x, a.y - b.y) / g.dist;
      if (art.layer === "endereco"){ art.addrTxt = clamp(g.z0 * r, 14, 110); syncArtSliders(); }
      else if (art.layer === "texto"){ art.txt = clamp(g.z0[0] * r, 20, 160); art.addrTxt = clamp(g.z0[1] * r, 14, 110); syncArtSliders(); }
      else if (art.layer === "igreja") art.cf.z = clamp(g.z0 * r, .3, 4);
      else if (art.layer === "logo"){ art.lg.s = clamp(g.z0 * r, 3, 80); syncArtLogo(); }
      else art.zoom = clamp(g.z0 * r, 1, 4);
      drawArt(); return;
    }
    const dx = p.x - g.last.x, dy = p.y - g.last.y;
    if (art.layer === "apagar") paint(g.last, p);
    else if (art.layer === "endereco"){ art.ax = clamp(art.ax + dx / art.fmt.w, -.6, .6); art.ay = clamp(art.ay - dy / art.fmt.h * 100, -90, 90); }
    else if (art.layer === "texto"){ art.xOff = clamp(art.xOff + dx / art.fmt.w, -.45, .45); art.y = clamp(art.y - dy / art.fmt.h * 100, -10, 92); }
    else if (art.layer === "igreja" && art.bg){ art.cf.x = clamp(art.cf.x + dx / art.fmt.w, -1, 1); art.by = clamp(art.by + dy / art.fmt.h * 100, -40, 100); }
    else if (art.layer === "logo"){ art.lg.x = clamp(art.lg.x + dx / art.fmt.w, 0, 1); art.lg.y = clamp(art.lg.y - dy / art.fmt.h * 100, -5, 95); }
    else if (art.img) pan(art, { w: art.fmt.w, h: art.fmt.h }, art.img, dx, dy);
    g.last = p; drawArt();
  });
  const up = e => {
    if (art.pick) frUp(e.pointerId);
    pts.delete(e.pointerId);
    if (!pts.size){ if (g && art.layer !== "apagar") saveArtPref(); g = null; }
    else if (g){ g.last = [...pts.values()][0]; g.dist = 0; }
  };
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  cv.addEventListener("wheel", e => {
    e.preventDefault(); const f = e.deltaY < 0 ? 1.06 : 1 / 1.06;
    if (art.layer === "endereco"){ art.addrTxt = clamp(art.addrTxt * f, 14, 110); syncArtSliders(); saveArtPref(); }
    else if (art.layer === "texto"){ art.txt = clamp(art.txt * f, 20, 160); art.addrTxt = clamp(art.addrTxt * f, 14, 110); syncArtSliders(); saveArtPref(); }
    else if (art.layer === "igreja"){ art.cf.z = clamp(art.cf.z * f, .3, 4); saveArtPref(); }
    else if (art.layer === "logo"){ art.lg.s = clamp(art.lg.s * f, 3, 80); syncArtLogo(); saveArtPref(); }
    else if (art.layer === "arte") art.zoom = clamp(art.zoom * f, 1, 4);
    drawArt();
  }, { passive: false });
})();

/* apagar: preenche a área marcada com as cores em volta */
function inpaint(img, mask){
  const W = img.width, H = img.height;
  const md = mask.getContext("2d").getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (md[(y * W + x) * 4 + 3] > 20){ if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return false;
  const pad = Math.max(24, Math.round(Math.max(x1 - x0, y1 - y0) * .35));
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(W - 1, x1 + pad); y1 = Math.min(H - 1, y1 + pad);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const ctx = img.getContext("2d", { willReadFrequently: true });
  const id = ctx.getImageData(x0, y0, w, h), d = id.data;
  const levels = [];
  let L = { w, h, r: new Float32Array(w * h), g: new Float32Array(w * h), b: new Float32Array(w * h), k: new Float32Array(w * h) };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++){
    const i = y * w + x, m = md[((y + y0) * W + (x + x0)) * 4 + 3] > 20 ? 0 : 1;
    L.k[i] = m; L.r[i] = d[i * 4] * m; L.g[i] = d[i * 4 + 1] * m; L.b[i] = d[i * 4 + 2] * m;
  }
  levels.push(L);
  while (L.w > 1 || L.h > 1){
    const nw = Math.max(1, Math.ceil(L.w / 2)), nh = Math.max(1, Math.ceil(L.h / 2));
    const N = { w: nw, h: nh, r: new Float32Array(nw * nh), g: new Float32Array(nw * nh), b: new Float32Array(nw * nh), k: new Float32Array(nw * nh) };
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++){
      let r = 0, gg = 0, bb = 0, k = 0;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++){
        const sx = Math.min(L.w - 1, x * 2 + dx), sy = Math.min(L.h - 1, y * 2 + dy), j = sy * L.w + sx;
        r += L.r[j]; gg += L.g[j]; bb += L.b[j]; k += L.k[j];
      }
      const i = y * nw + x;
      if (k > 0){ N.r[i] = r / k; N.g[i] = gg / k; N.b[i] = bb / k; N.k[i] = Math.min(1, k); }
      N.r[i] *= N.k[i] ? 1 : 0;
    }
    for (let i = 0; i < nw * nh; i++){ N.r[i] *= N.k[i]; N.g[i] *= N.k[i]; N.b[i] *= N.k[i]; }
    levels.push(N); L = N;
  }
  const col = lv => { const n = lv.w * lv.h, o = { r: new Float32Array(n), g: new Float32Array(n), b: new Float32Array(n) };
    for (let i = 0; i < n; i++){ const k = lv.k[i] || 1e-6; o.r[i] = lv.r[i] / k; o.g[i] = lv.g[i] / k; o.b[i] = lv.b[i] / k; } return o; };
  let C = col(levels[levels.length - 1]);
  for (let li = levels.length - 2; li >= 0; li--){
    const lv = levels[li], up = levels[li + 1], cc = col(lv), n = lv.w * lv.h;
    for (let y = 0; y < lv.h; y++) for (let x = 0; x < lv.w; x++){
      const i = y * lv.w + x, k = lv.k[i];
      if (k >= 1) continue;
      const fx = Math.min(up.w - 1, Math.max(0, (x - .5) / 2)), fy = Math.min(up.h - 1, Math.max(0, (y - .5) / 2));
      const ax = Math.floor(fx), ay = Math.floor(fy), bx = Math.min(up.w - 1, ax + 1), by = Math.min(up.h - 1, ay + 1), tx = fx - ax, ty = fy - ay;
      const s = (A, j) => A[j];
      const bil = A => (s(A, ay * up.w + ax) * (1 - tx) + s(A, ay * up.w + bx) * tx) * (1 - ty) + (s(A, by * up.w + ax) * (1 - tx) + s(A, by * up.w + bx) * tx) * ty;
      cc.r[i] = cc.r[i] * k + bil(C.r) * (1 - k); cc.g[i] = cc.g[i] * k + bil(C.g) * (1 - k); cc.b[i] = cc.b[i] * k + bil(C.b) * (1 - k);
    }
    C = cc;
  }
  let sum = 0, sum2 = 0, cnt = 0;
  for (let i = 0; i < w * h; i++) if (levels[0].k[i]){ const l = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3; sum += l; sum2 += l * l; cnt++; }
  const grain = cnt ? Math.min(10, Math.sqrt(Math.max(0, sum2 / cnt - (sum / cnt) ** 2)) * .12) : 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++){
    const i = y * w + x; if (levels[0].k[i]) continue;
    const ma = md[((y + y0) * W + (x + x0)) * 4 + 3] / 255, n = (Math.random() - .5) * 2 * grain;
    d[i * 4] = d[i * 4] * (1 - ma) + (C.r[i] + n) * ma; d[i * 4 + 1] = d[i * 4 + 1] * (1 - ma) + (C.g[i] + n) * ma; d[i * 4 + 2] = d[i * 4 + 2] * (1 - ma) + (C.b[i] + n) * ma;
  }
  ctx.putImageData(id, x0, y0);
  return true;
}
$("#eraseGo").addEventListener("click", () => {
  if (!art.img) return toast("Escolha a arte primeiro");
  if (!art.mask || !art.maskDirty) return toast("Pinte com o dedo o que quer apagar");
  const copy = document.createElement("canvas"); copy.width = art.img.width; copy.height = art.img.height; copy.getContext("2d").drawImage(art.img, 0, 0);
  art.undo.push(copy); if (art.undo.length > 6) art.undo.shift();
  const sm = document.createElement("canvas"); sm.width = art.mask.width; sm.height = art.mask.height;
  const sx = sm.getContext("2d"); softMask(sx, art.mask);
  const ok = inpaint(art.img, sm); art.imgVer++;
  resetMask(); drawArt(); sessSaveArt();
  toast(ok ? "Apagado. Não ficou bom? Toque em Desfazer." : "Nada marcado");
});
$("#eraseClear").addEventListener("click", () => { resetMask(); drawArt(); });
$("#eraseUndo").addEventListener("click", () => {
  const c = art.undo.pop(); if (!c) return toast("Nada para desfazer");
  art.img = c; resetMask(); drawArt(); sessSaveArt();
});

/* desenho */
function wrapLines(ctx, text, maxW){
  const out = [];
  String(text).split("\n").forEach(par => {
    const words = par.split(/\s+/).filter(Boolean); let line = "";
    words.forEach(w => { const t = line ? line + " " + w : w; if (ctx.measureText(t).width > maxW && line){ out.push(line); line = w; } else line = t; });
    if (line) out.push(line);
  });
  return out;
}
function softMask(c, m){
  if ("filter" in c) c.filter = "blur(2px)";
  else { c.globalAlpha = .4; [[-2, 0], [2, 0], [0, -2], [0, 2]].forEach(([x, y]) => c.drawImage(m, x, y)); c.globalAlpha = 1; }
  c.drawImage(m, 0, 0); c.drawImage(m, 0, 0);
}
let fadeCv = null, edgeCv = null;
function churchY(H){ const h = chBandH(); return Math.max(-h * .6, Math.min(H - h * .4, H * art.by / 100)); }
function churchFlip(H){ return churchY(H) + chBandH() / 2 > H / 2; }
function drawChurch(ctx, W, H){
  if (art.church === "nao" || !art.bg || !art.chOp) return;
  const h = chBandH();
  if (!fadeCv) fadeCv = document.createElement("canvas");
  fadeCv.width = W; fadeCv.height = h;
  const f = fadeCv.getContext("2d"); f.clearRect(0, 0, W, h);
  const b = art.bg, base = Math.max(W / b.width, h / b.height), dw = b.width * base * art.cf.z, dh = b.height * base * art.cf.z;
  const mx = Math.max(0, (W + dw) / 2 - Math.min(dw, W) * .3) / W; art.cf.x = clamp(art.cf.x, -mx, mx);
  const dx = W / 2 + art.cf.x * W - dw / 2, dy = h / 2 + art.cf.y * h - dh / 2;
  if (!edgeCv) edgeCv = document.createElement("canvas");
  const es = Math.min(1, 1920 / Math.max(dw, dh)); // no iPhone, tela interna grande demais sai em branco
  edgeCv.width = Math.max(1, Math.round(dw * es)); edgeCv.height = Math.max(1, Math.round(dh * es));
  const e = edgeCv.getContext("2d");
  if (art.church === "misturar") e.filter = "grayscale(.35) contrast(1.05)";
  e.drawImage(b, 0, 0, edgeCv.width, edgeCv.height); e.filter = "none";
  const fx = Math.min(edgeCv.width * .14, W * .1 * es), eg = e.createLinearGradient(0, 0, edgeCv.width, 0), q = fx / edgeCv.width;
  eg.addColorStop(0, "rgba(0,0,0,0)"); eg.addColorStop(q, "rgba(0,0,0,1)"); eg.addColorStop(1 - q, "rgba(0,0,0,1)"); eg.addColorStop(1, "rgba(0,0,0,0)");
  const coversX = dx <= 0 && dx + dw >= W;
  if (!coversX){ e.globalCompositeOperation = "destination-in"; e.fillStyle = eg; e.fillRect(0, 0, edgeCv.width, edgeCv.height); e.globalCompositeOperation = "source-over"; }
  f.drawImage(edgeCv, dx, dy, dw, dh);
  const fl = churchFlip(H), g = fl ? f.createLinearGradient(0, h, 0, 0) : f.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(.55, "rgba(0,0,0,.7)"); g.addColorStop(1, "rgba(0,0,0,0)");
  f.globalCompositeOperation = "destination-in"; f.fillStyle = g; f.fillRect(0, 0, W, h);
  f.globalCompositeOperation = "source-over";
  ctx.save();
  ctx.globalAlpha = art.chOp / 100;
  ctx.globalCompositeOperation = art.church === "misturar" ? "luminosity" : "source-over";
  ctx.drawImage(fadeCv, 0, churchY(H));
  ctx.restore();
}
function renderArt(ctx, preview){
  const W = art.fmt.w, H = art.fmt.h, k = Math.min(W, H) / 1080;
  ctx.fillStyle = "#121214"; ctx.fillRect(0, 0, W, H);
  if (art.img){
    drawCover(ctx, art.img, { x: 0, y: 0, w: W, h: H }, art);
    if (preview && art.mask && art.maskDirty){
      const t = artXf(), tmp = document.createElement("canvas"); tmp.width = art.mask.width; tmp.height = art.mask.height;
      const tc = tmp.getContext("2d"); tc.drawImage(art.mask, 0, 0); tc.globalCompositeOperation = "source-in"; tc.fillStyle = "rgba(255,40,60,.55)"; tc.fillRect(0, 0, tmp.width, tmp.height);
      ctx.drawImage(tmp, t.x, t.y, art.img.width * t.sc, art.img.height * t.sc);
    }
  } else {
    ctx.fillStyle = "rgba(255,255,255,.45)"; ctx.font = "700 " + Math.round(44 * k) + "px Archivo, sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("Escolha a arte recebida", W / 2, H * .42);
  }
  if (art.flat) return; // imagem já pronta: igreja e endereço estão nela
  drawChurch(ctx, W, H); drawFront(ctx, preview);
  if (preview && art.layer === "igreja" && art.bg && art.church !== "nao"){
    ctx.save(); ctx.setLineDash([14 * k, 10 * k]); ctx.strokeStyle = "rgba(255,255,255,.8)"; ctx.lineWidth = 3 * k;
    ctx.strokeRect(4, churchY(H) + 4, W - 8, chBandH() - 8); ctx.restore();
  }
  let hl = art.noHours ? "" : $("#artHours").value.trim(), ad = $("#artAddr").value.trim();
  if (art.upper){ hl = hl.toLocaleUpperCase("pt-BR"); ad = ad.toLocaleUpperCase("pt-BR"); }
  if (!hl && !ad){ drawArtLogo(ctx, W, H, preview); return; }
  const maxW = W * .92;
  const fit = (txt, size, wgt) => {
    if (!txt) return { size, lines: [] };
    let sz = size; ctx.font = wgt + " " + sz + "px Oswald, 'Arial Narrow', sans-serif";
    const w = Math.max(...txt.split("\n").map(l => ctx.measureText(l).width));
    if (w > maxW){ sz = Math.max(size * .62, size * maxW / w); ctx.font = wgt + " " + sz + "px Oswald, 'Arial Narrow', sans-serif"; }
    return { size: sz, lines: wrapLines(ctx, txt, maxW) };
  };
  const H1 = fit(hl, art.txt * k, "600"), A1 = fit(ad, art.addrTxt * k, "500");
  const hs = H1.size, as = A1.size, hL = H1.lines, aL = A1.lines;
  const gap = hL.length && aL.length ? as * .55 : 0;
  const blockH = hL.length * hs * 1.12 + gap + aL.length * as * 1.2;
  let bottom = H - H * art.y / 100;
  const lim = artLogo();
  if (lim){
    const lw = W * art.lg.s / 100, lh = lw * (lim.naturalHeight || lim.height) / (lim.naturalWidth || lim.width);
    const lTop = H - H * art.lg.y / 100 - lh, lBot = lTop + lh;
    if (lBot > bottom - blockH && lTop < bottom) bottom = lTop - 14 * k;
  }
  const top = bottom - blockH, cx = W / 2 + art.xOff * W;
  if (art.shade){
    const st0 = Math.max(0, top - H * .18);
    const g = ctx.createLinearGradient(0, st0, 0, H);
    g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0," + (art.shade / 100 * .85) + ")");
    ctx.fillStyle = g; ctx.fillRect(0, st0, W, H - st0);
  }
  ctx.save();
  ctx.textAlign = "center"; ctx.textBaseline = "top"; ctx.fillStyle = "#ffffff";
  ctx.shadowColor = "rgba(0,0,0,.65)"; ctx.shadowBlur = 18 * k; ctx.shadowOffsetY = 3 * k;
  let y = top;
  ctx.font = "600 " + hs + "px Oswald, 'Arial Narrow', sans-serif";
  hL.forEach(l => { ctx.fillText(l, cx, y); y += hs * 1.12; });
  y += gap;
  ctx.font = "500 " + as + "px Oswald, 'Arial Narrow', sans-serif";
  const axp = art.ax * W, ayp = -H * art.ay / 100, aTop = y + ayp;
  aL.forEach(l => { ctx.fillText(l, cx + axp, y + ayp); y += as * 1.2; });
  ctx.restore();
  if (preview && art.layer === "endereco" && aL.length){
    ctx.save(); ctx.setLineDash([14 * k, 10 * k]); ctx.strokeStyle = "rgba(255,200,80,.95)"; ctx.lineWidth = 3 * k;
    ctx.strokeRect(W * .03 + axp, aTop - 10 * k, W * .94, aL.length * as * 1.2 + 20 * k); ctx.restore();
  }
  drawArtLogo(ctx, W, H, preview);
  if (preview && art.layer === "texto"){
    ctx.save(); ctx.setLineDash([14 * k, 10 * k]); ctx.strokeStyle = "rgba(255,255,255,.85)"; ctx.lineWidth = 3 * k;
    ctx.strokeRect(W * .03, top - 12 * k, W * .94, blockH + 24 * k); ctx.restore();
  }
}
function artLogo(){ const im = art.logoId && logoImgs.get(art.logoId); return im && (im.naturalWidth || im.width) ? im : null; }
function drawArtLogo(ctx, W, H, preview){
  const im = artLogo(); if (!im) return;
  const iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height;
  const lw = W * art.lg.s / 100, lh = lw * ih / iw, x = art.lg.x * W - lw / 2, y = H - H * art.lg.y / 100 - lh;
  ctx.drawImage(im, x, y, lw, lh);
  if (preview && art.layer === "logo"){
    const k = Math.min(W, H) / 1080;
    ctx.save(); ctx.setLineDash([14 * k, 10 * k]); ctx.strokeStyle = "rgba(255,255,255,.85)"; ctx.lineWidth = 3 * k;
    ctx.strokeRect(x - 6 * k, y - 6 * k, lw + 12 * k, lh + 12 * k); ctx.restore();
  }
}
function syncArtLogo(){ const el = $("#artLogoSize"); if (el){ el.value = Math.round(art.lg.s); $("#artLogoSizeV").textContent = Math.round(art.lg.s) + "%"; } }
function renderArtLogoChips(){
  const box = $("#artLogoChips"); if (!box) return;
  if (art.logoId && st.logos.length && !st.logos.find(l => l.id === art.logoId)) art.logoId = null;
  logoPicker(box, () => art.logoId, id => { art.logoId = id; if (id) art.layer = "logo"; saveArtPref(); renderLayers(); drawArt(); });
  syncArtLogo();
}
function drawArt(){
  const cv = $("#artPv"); if (!cv) return;
  if (cv.width !== art.fmt.w || cv.height !== art.fmt.h){ cv.width = art.fmt.w; cv.height = art.fmt.h; }
  renderArt(cv.getContext("2d"), true);
  saveSession(); autoFront();
}

/* ---------- Export ---------- */
async function makeBlob(kind){
  if (kind === "art" && art.detP) await Promise.race([art.detP, new Promise(r => setTimeout(r, 20000))]);
  const f = kind === "art" ? art.fmt : st.fmt;
  const c = document.createElement("canvas"); c.width = f.w; c.height = f.h;
  const ctx = c.getContext("2d");
  if (kind === "art") renderArt(ctx, false); else { usaPadrao(); render(ctx, false); }
  return new Promise(r => c.toBlob(r, "image/jpeg", .93));
}
async function exportCanvas(kind){
  const blob = await makeBlob(kind);
  const d = new Date(), pad = n => String(n).padStart(2, "0");
  const name = (kind === "art" ? "arte-" : "montagem-") + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + "-" + pad(d.getHours()) + pad(d.getMinutes()) + ".jpg";
  await saveFile(name, blob); toast("Imagem salva");
}
$("#modalClose").addEventListener("click", () => $("#modal").classList.remove("on"));
const curView = () => $("nav.top [aria-selected=true]").dataset.view;
$("#dlBtn").addEventListener("click", () => {
  if (curView() === "arte"){ if (!art.img) return toast("Escolha a arte primeiro"); exportCanvas("art"); }
  else { if (!st.slots.some(s => s.photoId)) return toast("Coloque pelo menos uma foto"); exportCanvas("mont"); }
});
async function saveFile(name, blob){
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = name; a.style.display = "none"; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return "ok";
}
function canShareFiles(){
  try{ return !!(navigator.canShare && navigator.canShare({ files: [new File([new Blob(["x"], { type: "image/jpeg" })], "t.jpg", { type: "image/jpeg" })] })); }catch(e){ return false; }
}

/* ---------- Prontas (na nuvem) ---------- */
const PB = "prontas";
const done = { items: [], editing: null, snaps: new Map(Object.entries(LS.get("snaps", {}) || {})), range: "hoje", mine: false };
function snapshot(){
  return { fmtId: st.fmt.id, fmtH: st.fmt.h, layoutId: st.layoutId, gap: st.gap, logoId: st.logoId, logoSize: st.logoSize, logoBottom: st.logoBottom, logoTopId: st.logoTopId, logoTopSize: st.logoTopSize, logoTopY: st.logoTopY,
    slots: st.slots.map(s => { const ph = s.photoId && st.photos.find(p => p.id === s.photoId); return Object.assign({}, s, ph ? { adj: JSON.parse(JSON.stringify(ph.adj)) } : {}); }), tx: Object.assign({}, st.tx) };
}
function restore(sn){
  st.fmt = FORMATS.find(f => f.id === sn.fmtId) || (sn.fmtId === "mold" && sn.fmtH ? { id: "mold", name: "Moldura", w: 1080, h: sn.fmtH } : FORMATS[0]);
  st.layoutId = sn.layoutId; st.gap = sn.gap; st.logoId = sn.logoId; st.logoSize = sn.logoSize; st.logoBottom = sn.logoBottom; st._logoTouched = true;
  st.logoTopId = sn.logoTopId || null; if (sn.logoTopSize) st.logoTopSize = sn.logoTopSize; if (sn.logoTopY != null) st.logoTopY = sn.logoTopY; syncTopSliders();
  st.slots = sn.slots.map(s => {
    const ph = st.photos.find(p => p.id === s.photoId);
    if (ph && s.adj) ph.adj = Object.assign(defaultAdj(), JSON.parse(JSON.stringify(s.adj)));
    const o = Object.assign({}, s, { photoId: ph ? s.photoId : null }); delete o.adj; return o;
  });
  if (sn.tx) st.tx = Object.assign({}, sn.tx);
  st.sel = 0;
  $("#gap").value = st.gap; $("#gapV").textContent = st.gap;
  $("#logoSize").value = st.logoSize; $("#logoSizeV").textContent = st.logoSize + "%";
  $("#logoBottom").value = st.logoBottom; $("#logoBottomV").textContent = st.logoBottom + "%";
  renderFormats(); renderLayoutChips(); renderLogoChips(); syncTxUI(); draw(); syncAdjUI();
}
const dayKey = v => { const d = new Date(v); return d.getFullYear() + "-" + d.getMonth() + "-" + d.getDate(); };
function dayLabel(v){
  const d = new Date(v);
  if (dayKey(d) === dayKey(Date.now())) return "Hoje";
  if (dayKey(d) === dayKey(Date.now() - 864e5)) return "Ontem";
  return DIAS[d.getDay()] + ", " + d.getDate() + " de " + MESES[d.getMonth()];
}
function sinceISO(){
  if (done.range === "hoje"){ const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); }
  if (done.range === "all") return null;
  return new Date(Date.now() - done.range * 864e5).toISOString();
}
function updateAddBtn(){
  $("#addLbl").textContent = done.editing && done.editKind === (curView() === "arte" ? "art" : "mont") ? "Atualizar" : "Pronto";
  const n = done.items.filter(i => dayKey(i.created_at) === dayKey(Date.now())).length;
  const bd = $("#doneBadge");
  if (bd.textContent !== String(n)){ bd.textContent = n; bd.classList.remove("pop"); void bd.offsetWidth; bd.classList.add("pop"); }
  bd.hidden = !n; renderHome();
}
function renderDoneFilter(){
  chipGroup($("#doneFilter"), [["hoje", "Hoje"], [7, "7 dias"], [30, "30 dias"], ["all", "Todas"]], () => done.range, v => { done.range = v; }, loadDone);
  const b = document.createElement("button"); b.className = "chip txt"; b.setAttribute("aria-pressed", done.mine); b.textContent = "Só as minhas";
  b.addEventListener("click", () => { done.mine = !done.mine; renderDoneFilter(); loadDone(); });
  $("#doneFilter").appendChild(b);
}
function sortDone(){
  done.items.sort((a, b) => dayKey(a.created_at) !== dayKey(b.created_at) ? new Date(b.created_at) - new Date(a.created_at) : (a.ord || 0) - (b.ord || 0));
}
const subDe = p => (/_sub_([0-9a-f-]{36})\.jpg$/.exec(String(p)) || [])[1] || null;
async function loadDone(){
  if (!SB || !st.me) return;
  let q = SB.from("prontas").select("id,path,kind,ord,created_at,created_by,author").order("created_at", { ascending: false }).limit(400);
  const since = sinceISO(); if (since) q = q.gte("created_at", since);
  const r = await q;
  if (r.error){ toast("Não deu para carregar as prontas" + errHint(r.error), 3600); return; }
  done.todas = new Map(r.data.map(x => [x.id, x])); // as trocadas por uma correção saem da lista
  const fora = new Map(); r.data.forEach(x => { const s = subDe(x.path); if (s && !fora.has(s)) fora.set(s, x); });
  const minha = x => { for (let n = 0; x && n < 20; n++){ if (x.created_by === st.me.id) return true; x = done.todas.get(subDe(x.path)); } return false; };
  r.data = r.data.filter(x => !fora.has(x.id) && (!done.mine || minha(x)));
  const old = new Map(done.items.map(i => [i.id, i]));
  const need = r.data.filter(x => { const o = old.get(x.id); return !(o && o.url && o.path === x.path); }).map(x => x.path);
  const urls = new Map();
  if (need.length){
    const s = await SB.storage.from(PB).createSignedUrls(need, 6 * 3600);
    (s.data || []).forEach(u => { if (u.signedUrl) urls.set(u.path, u.signedUrl); });
  }
  done.items = r.data.map(x => {
    const o = old.get(x.id), same = o && o.path === x.path;
    return Object.assign({}, x, { url: urls.get(x.path) || (same ? o.url : null), blob: same ? o.blob : null, on: !!(o && o.on) });
  });
  for (const p of await filaRows()) if (!done.items.find(i => i.id === p.rid)){ const o = old.get(p.rid); done.items.push({ id: p.rid, path: p.path, kind: p.kind, ord: p.ord, author: p.author, created_at: new Date(p.ord).toISOString(), created_by: st.me.id, blob: p.blob, url: (o && o.url) || URL.createObjectURL(p.blob), on: !!(o && o.on), pend: p.id }); }
  sortDone(); renderDone(); setTimeout(mandaBases, 2500);
  let mudou = false; fluxo.thumbs.forEach((v, id) => { let x = done.todas.get(id); for (let n = 0; fora.has(id) && n < 20; n++){ x = fora.get(id); id = x.id; } if (x && x.path !== v.path) mudou = true; });
  if (mudou && fluxo.on){ fluxo.thumbs.clear(); loadFluxo(true); }
}
function renderDone(){
  const g = $("#doneGrid"); g.innerHTML = "";
  $("#doneEmpty").hidden = done.items.length > 0;
  let lastDay = null, n = 0;
  done.items.forEach((it, i) => {
    const dk = dayKey(it.created_at);
    if (dk !== lastDay){ lastDay = dk; n = 0; const h = document.createElement("div"); h.className = "dayh"; h.textContent = dayLabel(it.created_at); g.appendChild(h); }
    n++;
    const prev = done.items[i - 1], next = done.items[i + 1];
    const canPrev = prev && dayKey(prev.created_at) === dk, canNext = next && dayKey(next.created_at) === dk;
    const c = document.createElement("div"); c.className = "card" + (it.on ? " on" : "");
    c.innerHTML = '<img alt="" loading="lazy"><button class="ck" aria-label="Marcar">' + (it.on ? "✓" : "") + '</button><span class="zoomhint" aria-hidden="true">⤢</span><div class="bar"><span class="num"><span class="n"></span><span class="by"></span></span>' +
      '<button data-a="l" aria-label="Mover para antes">◀</button><button data-a="r" aria-label="Mover para depois">▶</button>' +
      '<button data-a="e" aria-label="Editar">✎</button>' + "</div>";
    if (it.url) c.querySelector("img").src = it.url;
    if (it.pend){ const t = document.createElement("span"); t.className = "pend"; t.textContent = "Sobe quando a internet voltar"; c.appendChild(t); }
    c.querySelector(".n").textContent = String(n).padStart(2, "0") + (it.kind === "art" ? " arte" : "");
    c.querySelector(".by").textContent = it.author || "";
    c.querySelector(".ck").addEventListener("click", () => { it.on = !it.on; if (it.on) getBlob(it).catch(() => {}); renderDone(); });
    c.querySelector("img").addEventListener("click", () => openViewer(i));
    const l = c.querySelector('[data-a="l"]'), rgt = c.querySelector('[data-a="r"]');
    l.disabled = !canPrev || it.pend || prev.pend; rgt.disabled = !canNext || it.pend || next.pend;
    l.addEventListener("click", () => canPrev && swapOrd(it, prev));
    rgt.addEventListener("click", () => canNext && swapOrd(it, next));
    c.querySelector('[data-a="e"]').addEventListener("click", () => editItem(it));
    g.appendChild(c);
  });
  const m = done.items.filter(i => i.on).length;
  $("#selInfo").textContent = done.items.length ? m + " de " + done.items.length + " marcada(s)" : "";
  updateAddBtn();
}
/* ---------- Ver grande e editar qualquer pronta ---------- */
function saveSnaps(){
  const o = {}; [...done.snaps.entries()].slice(-200).forEach(([k, v]) => { o[k] = v; });
  LS.set("snaps", o);
}
function setSnap(id, sn, path){ if (path){ sn.path = path; sn.base = 1; } done.snaps.delete(id); done.snaps.set(id, sn); saveSnaps(); }
function closestFmt(w, h){
  const r = Math.log(w / h);
  return FORMATS.reduce((b, f) => Math.abs(Math.log(f.w / f.h) - r) < Math.abs(Math.log(b.w / b.h) - r) ? f : b);
}
async function abriuSolta(abre){
  abre(); const ph = fotoColada(); let tirou = false;
  if (ph){ toast("Conferindo a logo…", 1500); await new Promise(r => setTimeout(r, 40)); tirou = soltaLogo(ph, true); if (tirou){ setLogoSliders(); renderLogoChips(); renderTray(); draw(); } }
  toast(tirou ? "Tirei a logo que estava colada por baixo. Confira e toque em Atualizar." : "Fotos soltas. Arrume e toque em Atualizar.", tirou ? 5000 : 3400);
}
async function editItem(it){
  if (it.pend) return toast("Esta ainda não subiu. Edite quando a internet voltar.", 3200);
  closeViewer();
  if (artEd()) endArtEdit();
  if (it.kind === "art") return editArt(it);
  const sn = done.snaps.get(it.id), abre = () => { done.editing = it.id; done.editKind = "mont"; updateAddBtn(); $('nav.top [data-view="mont"]').click(); };
  if (sn && (!sn.path || sn.path === it.path) && sn.slots.some(s => s.photoId) && sn.slots.every(s => !s.photoId || st.photos.find(p => p.id === s.photoId))){
    restore(sn); return abriuSolta(abre);
  }
  toast("Abrindo para editar…");
  try{
    const b = await SB.storage.from(PB).download(basePath(it.path));
    if (b.error && isNet(b.error)) throw b.error;
    if (!b.error && await abreMont(b.data, it)) return abriuSolta(abre);
    const ph = await fotoDe(await getBlob(it), "pronta-" + String(it.id).slice(0, 6)), c = ph.work;
    st.photos.push(ph); sessSavePhoto(ph, Date.now());
    st.fmt = closestFmt(c.width, c.height); st.layoutId = "b1"; st.gap = 0;
    st.logoId = null; st.logoTopId = null; st._logoTouched = true; st.tx = Object.assign(st.tx, { text: "" });
    syncSlots(); st.slots.forEach((s, i) => { s.photoId = i === 0 ? ph.id : null; s.zoom = 1; s.ox = 0; s.oy = 0; }); st.sel = 0;
    await new Promise(r => setTimeout(r, 30)); // deixa o aviso aparecer antes da conta
    const solta = soltaLogo(ph);
    renderFormats(); renderLayoutChips(); renderLogoChips(); syncTopSliders(); setLogoSliders(); syncTxUI(); renderTray(); draw(); syncAdjUI(); abre();
    if (solta) return toast(logoTravada() ? "Soltei a logo e coloquei no padrão da equipe. Confira e toque em Atualizar." : "Soltei a logo. Mude o tamanho na aba Logo e toque em Atualizar.", 5000);
    toast(it.created_by && st.me && it.created_by !== st.me.id ? "Esta é antiga e está tudo colado. Para soltar, peça para " + (it.author || "quem fez") + " abrir o app atualizado, ou apague a logo com a borracha e escolha de novo." : "Esta é antiga e está tudo colado. Para trocar a logo, apague com a borracha e escolha de novo.", 6500);
  }catch(e){ toast("Não deu para abrir esta imagem" + errHint(e), 3600); }
}
/* Montagem antiga: acha a logo colada no rodapé, apaga e devolve ela solta.
   1º testa os tamanhos exatos do app (de 0,5 em 0,5); se não bater, procura a mesma figura em qualquer tamanho e altura (outro arquivo da mesma logo). */
function achaLogo(c){
  const W = c.width, H = c.height, d = c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, W, H).data; let best = null;
  const dif = (x, y, p) => { const i = (y * W + x) * 4; return (Math.abs(d[i] - p[2]) + Math.abs(d[i + 1] - p[3]) + Math.abs(d[i + 2] - p[4])) / 3; };
  const media = (P, n, lw, lh, x0, y0, lim) => { let s = 0, q = 0; for (let i = 0; i < n; i++){ const px = Math.floor(x0 + P[i][0] * lw), py = Math.floor(y0 + P[i][1] * lh); if (px < 0 || py < 0 || px >= W || py >= H) continue; s += Math.min(90, dif(px, py, P[i])); q++; if (lim && q === 12 && s / q > lim) return 999; } return q < n * .7 ? 999 : s / q; };
  const pega = (v, n) => { const o = []; let s = 7; for (let i = 0; i < n; i++){ s = (s * 48271) % 2147483647; o.push(v[s % v.length]); } return o; };
  const ts = [];
  st.logos.forEach(l => {
    const im = logoImgs.get(l.id), iw = im && (im.naturalWidth || im.width), ih = im && (im.naturalHeight || im.height); if (!iw || !ih) return;
    let t = l._tpl; if (!t || t.im !== im) t = l._tpl = moldeLogo(im, iw, ih);
    if (t.den.length < 30 || t.fora.length < 20) return;
    ts.push({ l, im, iw, ih, t, D: pega(t.den, 220), F: pega(t.fora, 220) });
  });
  const prova = (T, lw, lh, x0, y0, z, b, max) => {
    if (media(T.D, 40, lw, lh, x0, y0, max + 12) > max + 6) return;
    const e = media(T.D, 220, lw, lh, x0, y0); if (e > max) return;
    const f = media(T.F, 220, lw, lh, x0, y0); if (f === 999 || f < 22 || f < e * 2) return;
    const nota = f - e * 3 + Math.min(z, 30) * .1; if (!best || nota > best.nota) best = { nota, l: T.l, im: T.im, z, b, x0, y0, lw, lh };
  };
  for (const T of ts) for (let z = 4; z <= 150; z += .5){
    const lw = W * z / 100, lh = lw * T.ih / T.iw, tw = lw * T.t.bw; if (tw > W * 1.02 || tw < 16) continue;
    for (let b = -40; b <= 30; b += .5) prova(T, lw, lh, (W - lw) / 2, H - H * b / 100 - lh, z, b, 22);
  }
  if (best) return best;
  for (const T of ts) for (let tw = W * .05; tw <= W * .8; tw *= 1.03){
    const lw = tw / T.t.bw, lh = lw * T.ih / T.iw, th = lh * T.t.bh, x0 = W / 2 - lw * T.t.cx, z = lw / W * 100;
    for (let y = H * .5; y + th <= H * 1.01; y += Math.max(2, th * .03)){ const y0 = y - T.t.by * lh; prova(T, lw, lh, x0, y0, z, (H - y0 - lh) / H * 100, 24); }
  }
  if (best){ // encosta certinho
    const T = ts.find(t => t.l === best.l);
    for (let k = 0; k < 2; k++){ const o = best, a = k ? 1 : 3; for (let dz = -a; dz <= a; dz++) for (let dy = -a; dy <= a; dy++) for (let dx = -a; dx <= a; dx++){ const lw = o.lw + dz * (k ? 1 : 2) / T.t.bw, lh = lw * T.ih / T.iw, x0 = o.x0 + (o.lw - lw) * T.t.cx + dx, y0 = o.y0 + (o.lh - lh) * (T.t.by + T.t.bh / 2) + dy; prova(T, lw, lh, x0, y0, lw / W * 100, (H - y0 - lh) / H * 100, 24); } }
    best.livre = true;
  }
  return best;
}
function moldeLogo(im, iw, ih){ // pontos da figura e de fora dela, já sem a borda transparente do arquivo
  const mk = (w, h, sx, sy, sw, sh) => { const t = document.createElement("canvas"); t.width = w; t.height = h; const x = t.getContext("2d"); x.drawImage(im, sx, sy, sw, sh, 0, 0, w, h); return x.getImageData(0, 0, w, h).data; };
  const k0 = 400 / Math.max(iw, ih), w0 = Math.max(1, Math.round(iw * k0)), h0 = Math.max(1, Math.round(ih * k0)), q = mk(w0, h0, 0, 0, iw, ih); let x0 = w0, y0 = h0, x1 = -1, y1 = -1;
  for (let y = 0; y < h0; y++) for (let x = 0; x < w0; x++) if (q[(y * w0 + x) * 4 + 3] > 60){ if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const r = { im, den: [], fora: [] }; if (x1 < 0) return r;
  const bx = x0 / w0, by = y0 / h0, bw = (x1 - x0 + 1) / w0, bh = (y1 - y0 + 1) / h0, ar = bh * ih / (bw * iw), w = ar > 2 ? Math.round(960 / ar) : 480, h = Math.max(1, Math.round(w * ar)), a = mk(w, h, bx * iw, by * ih, bw * iw, bh * ih);
  Object.assign(r, { by, bw, bh, cx: bx + bw / 2 });
  const al = (px, py) => px < 0 || py < 0 || px >= w || py >= h ? 0 : a[(py * w + px) * 4 + 3], rel = (px, py, k) => [bx + (px + .5) / w * bw, by + (py + .5) / h * bh, a[k], a[k + 1], a[k + 2]];
  for (let py = -12; py < h + 12; py++) for (let px = -12; px < w + 12; px++){
    if (al(px, py) > 245){ if (al(px - 2, py) > 245 && al(px + 2, py) > 245 && al(px, py - 2) > 245 && al(px, py + 2) > 245) r.den.push(rel(px, py, (py * w + px) * 4)); }
    else if (al(px, py) < 5) for (const [ox, oy] of [[10, 0], [-10, 0], [0, 10], [0, -10]]) if (al(px + ox, py + oy) > 245){ r.fora.push(rel(px, py, ((py + oy) * w + px + ox) * 4)); break; }
  }
  return r;
}
function tapaFuros(m){ // o miolo da logo (ex.: a pomba) também sai, senão sobra pedaço quando há uma logo por cima da outra
  const x = m.getContext("2d", { willReadFrequently: true }), W = m.width, H = m.height, im = x.getImageData(0, 0, W, H), d = im.data, v = new Uint8Array(W * H); let n = 0;
  for (let i = 0; i < W * H; i++) if (d[i * 4 + 3] > 20){ v[i] = 1; n++; }
  const enche = (i0, marca) => { const p = [i0], o = [i0]; v[i0] = marca; while (p.length){ const i = p.pop(), px = i % W; for (const j of [px ? i - 1 : -1, px < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < W * H && !v[j]){ v[j] = marca; p.push(j); o.push(j); } } return o; };
  for (let k = 0; k < W; k++){ if (!v[k]) enche(k, 2); if (!v[(H - 1) * W + k]) enche((H - 1) * W + k, 2); } for (let k = 0; k < H; k++){ if (!v[k * W]) enche(k * W, 2); if (!v[k * W + W - 1]) enche(k * W + W - 1, 2); }
  const lim = n * .4; for (let i = 0; i < W * H; i++) if (!v[i]){ const o = enche(i, 3); if (o.length < lim) o.forEach(j => { d[j * 4 + 3] = 255; }); }
  x.putImageData(im, 0, 0); return n;
}
function soltaLogo(ph, manter){
  let w = ph.work, ult = null, nvz = 0, copy = null;
  if (!w.getContext){ const c = document.createElement("canvas"); c.width = w.width; c.height = w.height; c.getContext("2d").drawImage(w, 0, 0); w = ph.work = c; }
  for (; nvz < 3; nvz++){ // pode haver mais de uma colada
    let a = null; try{ a = achaLogo(w); }catch(e){ console.warn("logo colada", e); } if (!a) break;
    const m = document.createElement("canvas"); m.width = w.width; m.height = w.height;
    const x = m.getContext("2d", { willReadFrequently: true }), g = Math.max(2, Math.round(w.width / (a.livre ? 250 : 360)));
    for (let k = 0; k < 2; k++) for (const [i, j] of [[0, 0], [g, 0], [-g, 0], [0, g], [0, -g], [g, g], [-g, g], [g, -g], [-g, -g]]) x.drawImage(a.im, a.x0 + i, a.y0 + j, a.lw, a.lh);
    if (tapaFuros(m) > m.width * m.height * .2) break; // moldura grande: apagar estragaria a foto
    if (!copy){ copy = document.createElement("canvas"); copy.width = w.width; copy.height = w.height; copy.getContext("2d").drawImage(w, 0, 0); }
    inpaint(w, m); ult = ult || a;
  }
  if (!ult) return false;
  eUndo.push({ id: ph.id, c: copy }); if (eUndo.length > 8) eUndo.shift();
  ph.proc = null; ph.procKey = ""; ph.thumb = makeThumb(w); sessSavePhoto(ph, ph.seq || Date.now());
  if (!manter || !st.logoId){ st.logoId = ult.l.id; st.logoSize = clamp(Math.round(ult.z * 2) / 2, 4, 150); st.logoBottom = clamp(Math.round(ult.b * 2) / 2, -40, 30); }
  usaPadrao(); return true;
}
/* Uma foto só, do tamanho exato da arte: é imagem já pronta reaberta; pode ter logo colada por baixo da nova */
function fotoColada(){
  const cheias = st.slots.filter(s => s.photoId); if (cells().length !== 1 || cheias.length !== 1) return null;
  const ph = st.photos.find(p => p.id === cheias[0].photoId); if (!ph) return null;
  return /^pronta-/.test(ph.name) || (Math.abs(ph.work.width / ph.work.height - st.fmt.w / st.fmt.h) < .004 && ph.work.width === st.fmt.w) ? ph : null;
}
$("#logoTira").addEventListener("click", async () => {
  const s = st.slots[st.sel], ph = s && st.photos.find(p => p.id === s.photoId); if (!ph) return toast("Toque primeiro na foto que tem a logo colada");
  toast("Procurando a logo…", 1500); await new Promise(r => setTimeout(r, 40));
  if (soltaLogo(ph, true)){ setLogoSliders(); renderLogoChips(); renderTray(); draw(); return toast("Logo colada apagada. Confira e toque em " + (done.editing ? "Atualizar." : "Pronto."), 4000); }
  if (!st.erase) setErase(true); toast("Não achei sozinho. Pinte a logo com o dedo e toque em Apagar.", 4500);
});
async function fotoDe(blob, name){
  const img = await decodeBlob(blob), c = document.createElement("canvas"); c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
  c.getContext("2d").drawImage(img, 0, 0);
  return { id: uid(), name, work: c, thumb: makeThumb(c), adj: defaultAdj(), proc: null, procKey: "", taken: 0 };
}
/* As fotos soltas da montagem sobem junto da imagem pronta ("_base.jpg"): fotos em sequência e, no fim, os ajustes.
   Assim qualquer pessoa da equipe corrige a montagem de outra. */
async function montBase(sn){
  const ids = [...new Set(sn.slots.map(s => s.photoId).filter(Boolean))], fs = ids.map(id => st.photos.find(p => p.id === id));
  if (!ids.length || fs.some(f => !f)) return null;
  const lado = ids.length < 3 ? 1800 : ids.length < 5 ? 1440 : 1200, blobs = [];
  for (const f of fs){
    const k = Math.min(1, lado / Math.max(f.work.width, f.work.height)); let c = f.work;
    if (k < 1){ c = document.createElement("canvas"); c.width = Math.round(f.work.width * k); c.height = Math.round(f.work.height * k); c.getContext("2d").drawImage(f.work, 0, 0, c.width, c.height); }
    const b = await canvasBlob(c, .84); if (!b) return null; blobs.push(b); if (c !== f.work) c.width = c.height = 0;
  }
  const l = allLayouts().find(x => x.id === sn.layoutId) || BUILTIN[0];
  return new Blob([...blobs, MARCA + JSON.stringify({ v: 1, tipo: "mont", sn, rows: l.rows, fotos: blobs.map((b, i) => ({ id: ids[i], tam: b.size })) })], { type: "image/jpeg" });
}
function limpaAdj(a){
  const d = defaultAdj(); a = a || {};
  Object.keys(d).forEach(k => { if (k !== "curve" && isFinite(+a[k])) d[k] = clamp(+a[k], -100, 100); });
  if (Array.isArray(a.curve) && a.curve.length > 1 && a.curve.length < 40 && a.curve.every(p => Array.isArray(p) && isFinite(+p[0]) && isFinite(+p[1]))) d.curve = a.curve.map(p => [clamp(+p[0], 0, 1), clamp(+p[1], 0, 1)]);
  return d;
}
async function abreMont(blob, it){
  let j = null; try{ j = await lerBase(blob); }catch(e){}
  if (!j || j.tipo !== "mont" || !j.sn || !Array.isArray(j.sn.slots) || !Array.isArray(j.fotos) || !Array.isArray(j.rows)) return false;
  const u = await blobBytes(blob), novas = [], de = new Map(); let pos = 0;
  for (const f of j.fotos.slice(0, 40)){
    const tam = +f.tam, ja = st.photos.find(p => p.id === f.id || p.src === f.id);
    if (!(tam > 0) || pos + tam > u.byteLength) return false;
    if (ja) de.set(f.id, ja.id);
    else { const ph = await fotoDe(new Blob([u.slice(pos, pos + tam)], { type: "image/jpeg" }), "foto"); ph.src = f.id; novas.push(ph); de.set(f.id, ph.id); }
    pos += tam;
  }
  const o = j.sn, n = (v, d, a, b) => isFinite(+v) && v !== null ? clamp(+v, a, b) : d, logo = id => st.logos.find(l => l.id === id) ? id : null, tx = Object.assign({}, st.tx);
  Object.keys(tx).forEach(k => { const v = (o.tx || {})[k]; if (typeof v === typeof tx[k]) tx[k] = typeof v === "string" ? v.slice(0, 400) : v; });
  if (!/^#[0-9a-f]{3,8}$/i.test(tx.color)) tx.color = "#ffffff";
  let lay = String(o.layoutId);
  if (!allLayouts().find(l => l.id === lay)){ lay = "tmp"; st.layTmp = { id: "tmp", name: "Desta montagem", rows: j.rows.slice(0, 8).map(r => ({ h: n(r && r.h, 1, .1, 10), cols: Math.round(n(r && r.cols, 1, 1, 4)) })) }; }
  st.photos.push(...novas); novas.forEach((p, i) => sessSavePhoto(p, Date.now() + i));
  restore({ fmtId: o.fmtId, fmtH: n(o.fmtH, 1350, 300, 4000), layoutId: lay, gap: n(o.gap, 0, 0, 200), logoId: logo(o.logoId), logoSize: n(o.logoSize, 9, 2, 150), logoBottom: n(o.logoBottom, 4.5, -40, 60),
    logoTopId: logo(o.logoTopId), logoTopSize: n(o.logoTopSize, 8, 2, 60), logoTopY: n(o.logoTopY, 3, -10, 40), tx,
    slots: o.slots.slice(0, 40).map(s => ({ photoId: de.get((s || {}).photoId) || null, zoom: n((s || {}).zoom, 1, .1, 10), ox: n((s || {}).ox, 0, -1e4, 1e4), oy: n((s || {}).oy, 0, -1e4, 1e4), adj: limpaAdj((s || {}).adj) })) });
  renderTray(); return true;
}
/* Montagens feitas antes desta versão: quem fez manda as fotos soltas sozinho, uma por vez, se ainda estiverem no aparelho */
let baseBusy = false;
async function mandaBases(){
  if (baseBusy || net.off || !st.me) return; baseBusy = true;
  try{
    for (const it of done.items.filter(i => i.kind === "mont" && !i.pend && i.created_by === st.me.id && Date.now() - new Date(i.created_at) < 30 * 864e5).slice(0, 40)){
      const sn = done.snaps.get(it.id); if (!sn || sn.base || (sn.path && sn.path !== it.path) || document.hidden || net.off) continue;
      const b = await montBase(sn); if (!b) continue;
      if (!done.items.includes(it) && !done.items.find(x => x.id === it.id && x.path === it.path)) continue;
      await sendBase(it.path, b); sn.base = 1; sn.path = it.path; saveSnaps(); await new Promise(r => setTimeout(r, 500));
    }
  }catch(e){ console.warn("bases", e); }finally{ baseBusy = false; }
}
const viewer = { i: 0 };
function openViewer(i){
  viewer.i = i; $("#viewer").classList.add("on"); document.body.style.overflow = "hidden"; renderViewer();
}
function closeViewer(){ $("#viewer").classList.remove("on"); document.body.style.overflow = ""; }
function renderViewer(){
  const it = done.items[viewer.i]; if (!it) return closeViewer();
  const im = $("#vImg"); im.src = it.url || ""; im.alt = "Prévia";
  $("#vCount").textContent = (viewer.i + 1) + " de " + done.items.length;
  $("#vInfo").textContent = [it.kind === "art" ? "Arte" : "Montagem", it.author, dayLabel(it.created_at)].filter(Boolean).join(" • ");
  $("#vPrev").disabled = viewer.i <= 0; $("#vNext").disabled = viewer.i >= done.items.length - 1;
  const mk = $("#vMark"); mk.textContent = it.on ? "✓ Marcada" : "Marcar"; mk.classList.toggle("primary", !!it.on);
}
function stepViewer(d){ const n = viewer.i + d; if (n >= 0 && n < done.items.length){ viewer.i = n; renderViewer(); } }
$("#vClose").addEventListener("click", closeViewer);
$("#vPrev").addEventListener("click", () => stepViewer(-1));
$("#vNext").addEventListener("click", () => stepViewer(1));
$("#vEdit").addEventListener("click", () => { const it = done.items[viewer.i]; if (it) editItem(it); });
$("#vMark").addEventListener("click", () => { const it = done.items[viewer.i]; if (!it) return; it.on = !it.on; if (it.on) getBlob(it).catch(() => {}); renderViewer(); renderDone(); });
$("#vShare").addEventListener("click", async () => {
  const it = done.items[viewer.i]; if (!it) return;
  try{
    const b = await getBlob(it), f = new File([b], (it.kind === "art" ? "arte" : "montagem") + ".jpg", { type: "image/jpeg" });
    if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f] }); else await saveFile(f.name, b);
  }catch(e){ if (e && e.name === "NotAllowedError") toast("Imagem pronta. Toque de novo em Enviar.", 3000); else if (e && e.name !== "AbortError") toast("Não deu para enviar. Tente baixar."); }
});
(() => {
  const v = $("#viewer"); let x0 = null, y0 = null;
  v.addEventListener("touchstart", e => { if (e.touches.length === 1){ x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; } }, { passive: true });
  v.addEventListener("touchend", e => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) stepViewer(dx < 0 ? 1 : -1);
    else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) closeViewer();
  });
  document.addEventListener("keydown", e => {
    if (!v.classList.contains("on")) return;
    if (e.key === "Escape") closeViewer(); else if (e.key === "ArrowLeft") stepViewer(-1); else if (e.key === "ArrowRight") stepViewer(1);
  });
})();

async function swapOrd(a, b){
  let oa = a.ord || 0, ob = b.ord || 0; if (oa === ob) ob = oa + 1;
  const [r1, r2] = await Promise.all([
    SB.from("prontas").update({ ord: ob }).eq("id", a.id).select(),
    SB.from("prontas").update({ ord: oa }).eq("id", b.id).select()
  ]);
  if (r1.error || r2.error || !r1.data.length || !r2.data.length){ toast("Você só pode mudar a ordem das suas montagens", 3400); return loadDone(); }
  a.ord = ob; b.ord = oa; sortDone(); renderDone();
}
async function getBlob(it){
  if (it.blob) return it.blob;
  const r = await SB.storage.from(PB).download(it.path);
  if (r.error) throw r.error;
  it.blob = r.data; return r.data;
}
$("#addBtn").addEventListener("click", async () => {
  const kind = curView() === "arte" ? "art" : "mont";
  if (kind === "art" && !art.img) return toast("Escolha a arte primeiro");
  if (kind === "mont" && !st.slots.some(s => s.photoId)) return toast("Coloque pelo menos uma foto");
  if (!SB || !st.me) return toast("Entre na sua conta primeiro");
  const btn = $("#addBtn"); btn.disabled = true; $("#addLbl").textContent = "Salvando…";
  try{
    const blob = await makeBlob(kind);
    const sn = kind === "mont" ? snapshot() : null, base = sn ? await montBase(sn) : await artBase();
    const ed = done.editing && done.editKind === kind ? done.items.find(i => i.id === done.editing) : null;
    /* corrigindo a de outra pessoa sem ser administrador: vira uma nova que toma o lugar da errada para toda a equipe */
    const troca = ed && !canDelete(ed) ? ed.id : ed ? subDe(ed.path) : null;
    const path = st.igreja.id + "/" + st.me.id + "/" + uid() + Date.now().toString(36) + (troca ? "_sub_" + troca : "") + ".jpg";
    if (ed && !canDelete(ed)){
      const p = { rid: newId(), path, kind, ord: ed.ord || Date.now(), author: (st.me.name || "").split(/\s+/)[0] };
      await sendPronta(p, blob, base);
      if (sn){ setSnap(p.rid, sn, path); done.editing = null; } else endArtEdit();
      showOk(blob, "Corrigida para toda a equipe", kind);
    } else if (ed){
      const up = await SB.storage.from(PB).upload(path, blob, { contentType: "image/jpeg" }); if (up.error) throw up.error;
      if (base) await sendBase(path, base);
      const r = await SB.from("prontas").update({ path }).eq("id", ed.id).select();
      if (r.error || !r.data.length){ SB.storage.from(PB).remove([path, basePath(path)]); throw r.error || new Error("Só quem criou ou o administrador pode alterar"); }
      SB.storage.from(PB).remove([ed.path, basePath(ed.path)]);
      if (sn){ setSnap(ed.id, sn, path); done.editing = null; } else endArtEdit();
      showOk(blob, "Atualizada nas Prontas", kind);
    } else {
      const p = { rid: newId(), path, kind, ord: Date.now(), author: (st.me.name || "").split(/\s+/)[0] };
      let guardada = net.off;
      if (!guardada){ try{ await sendPronta(p, blob, base); }catch(e){ if (!isNet(e)) throw e; guardada = true; } }
      if (guardada){
        await sessPut(Object.assign({ id: "__fila__" + p.rid, uid: st.me.id, blob, base: base ? await blobBytes(base) : null, link: fluxo.link }, p)); fluxo.link = null; showLink();
        if (!(await filaRows()).some(r => r.rid === p.rid)) throw new Error("sem internet e sem espaço no celular. Use Baixar.");
      }
      if (sn) setSnap(p.rid, sn, path);
      showOk(blob, guardada ? "Guardada. Sobe quando a internet voltar" : "Ficou pronta", kind);
      if (!guardada && fluxo.link) linkPronta(p.rid);
    }
    if (st.logoLivre){ st.logoLivre = false; usaPadrao(); }
    if (kind === "mont"){ st.slots.forEach(s => { s.photoId = null; s.zoom = 1; s.ox = 0; s.oy = 0; }); st.sel = 0; draw(); syncAdjUI(); }
    await loadDone();
  }catch(e){ toast("Não deu para salvar" + errHint(e), 3800); }
  finally{ btn.disabled = false; updateAddBtn(); }
});
const marked = () => done.items.filter(i => i.on);
const fileName = (it, i) => (it.kind === "art" ? "arte-" : "montagem-") + String(i + 1).padStart(2, "0") + ".jpg";
$("#selAll").addEventListener("click", () => { done.items.forEach(i => { i.on = true; getBlob(i).catch(() => {}); }); renderDone(); });
$("#selNone").addEventListener("click", () => { done.items.forEach(i => i.on = false); renderDone(); });
async function apagaTrocadas(it){
  for (let id = subDe(it.path), n = 0; id && n < 20; n++){
    const r = await SB.from("prontas").delete().eq("id", id).select(); if (r.error || !r.data || !r.data.length) return;
    const p = r.data[0].path; SB.storage.from(PB).remove([p, basePath(p)]); id = subDe(p);
  }
}
armButton($("#delSel"), "Apagar", async () => {
  const m = marked(); if (!m.length) return toast("Marque as que quer apagar");
  let ok = 0, no = 0;
  for (const it of m){
    if (it.pend){ await sessDel(it.pend); done.items = done.items.filter(x => x !== it); ok++; continue; }
    const r = await SB.from("prontas").delete().eq("id", it.id).select();
    if (!r.error && r.data && r.data.length){ ok++; SB.storage.from(PB).remove([it.path, basePath(it.path)]); await apagaTrocadas(it); done.snaps.delete(it.id); saveSnaps(); if (done.editing === it.id){ if (artEd()) endArtEdit(); else done.editing = null; } }
    else no++;
  }
  toast(ok + " apagada(s)" + (no ? ". " + no + " não são suas e só o administrador pode apagar." : ""), 3600);
  await loadDone();
});
$("#delSel").innerHTML = '<svg class="i"><use href="#i-trash"/></svg>Apagar';
$("#shareSel").hidden = !canShareFiles();
$("#shareSel").addEventListener("click", async () => {
  const m = marked(); if (!m.length) return toast("Marque pelo menos uma");
  const ready = m.every(i => i.blob);
  try{
    const blobs = await Promise.all(m.map(getBlob));
    const files = blobs.map((b, i) => new File([b], fileName(m[i], i), { type: "image/jpeg" }));
    await navigator.share({ files });
  }catch(e){
    if (e && e.name === "AbortError") return;
    if (!ready || (e && e.name === "NotAllowedError")) return toast("Imagens prontas. Toque de novo em Enviar no WhatsApp.", 3400);
    toast("Não deu para compartilhar. Use Baixar uma por uma.", 3600);
  }
});
$("#zipSel").addEventListener("click", async () => {
  const m = marked(); if (!m.length) return toast("Marque pelo menos uma");
  if (!window.JSZip) return toast("Não deu para carregar o ZIP. Use Baixar uma por uma.");
  const btn = $("#zipSel"); btn.disabled = true;
  try{
    const z = new JSZip();
    const blobs = await Promise.all(m.map(getBlob));
    blobs.forEach((b, i) => z.file(fileName(m[i], i), b));
    const blob = await z.generateAsync({ type: "blob" });
    const d = new Date(), pad = n => String(n).padStart(2, "0");
    await saveFile("montagens-" + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + ".zip", blob);
    toast(m.length + " imagem(ns) no ZIP");
  }catch(e){ toast("Não deu para baixar" + errHint(e), 3600); }
  finally{ btn.disabled = false; }
});
$("#oneSel").addEventListener("click", async () => {
  const m = marked(); if (!m.length) return toast("Marque pelo menos uma");
  try{
    for (let i = 0; i < m.length; i++){ await saveFile(fileName(m[i], i), await getBlob(m[i])); await new Promise(r => setTimeout(r, 450)); }
    toast(m.length + " imagem(ns) baixada(s)");
  }catch(e){ toast("Não deu para baixar" + errHint(e), 3600); }
});

/* ---------- Navigation ---------- */
/* barra de baixo: some ao descer a página e volta ao subir */
(() => {
  let last = window.scrollY, tick = false;
  const upd = () => {
    tick = false;
    const y = Math.max(0, window.scrollY), dy = y - last;
    if (y < 80 || dy < -6) document.body.classList.remove("navhide");

    if (Math.abs(dy) > 6 || y < 80) last = y;
  };
  window.addEventListener("scroll", () => { if (!tick){ tick = true; requestAnimationFrame(upd); } }, { passive: true });
  document.querySelector("nav.top").addEventListener("click", () => document.body.classList.remove("navhide"));
})();
$$("nav.top [data-view]").forEach(b => b.addEventListener("click", () => {
  $$("nav.top [data-view]").forEach(x => x.setAttribute("aria-selected", x === b));
  $$(".view").forEach(v => v.classList.toggle("on", v.id === "v-" + b.dataset.view));
  const v = b.dataset.view;
  $("#dlBar").hidden = v !== "mont" && v !== "arte"; viewChanged(v);
  if (v === "poster"){ renderPosterChips(); renderPoster(); }
  if (v === "fluxo"){ loadFluxo(); renderNotif(); }
  showLink();
  if (v === "done"){ renderDoneFilter(); loadDone(); }
  if (v === "arte") drawArt();
  if (v === "painel") loadPainel();
  window.scrollTo(0, 0);
}));
$$("#v-mont .seg button").forEach((b, i) => b.addEventListener("click", () => {
  b.parentElement.style.setProperty("--n", i); $("#v-mont .pbox").scrollTop = 0;
  $$("#v-mont .seg button").forEach(x => x.setAttribute("aria-selected", x === b));
  $$(".pane").forEach(p => p.classList.toggle("on", p.id === b.dataset.pane));
  if (b.dataset.pane === "p-ajustes") syncAdjUI();
}));

/* ---------- Fluxo da Mídia ---------- */
const VAPID_PUBLIC = "BF5MTRQKWgJYOTVfK-N1lzAaQF1lu-W6tmCgxJpIVdiduWFFgprT8gliQVjWSUxCEPqXPZ0Aa_SG3AGTXmq5rpg";
const FT = { convite: "Convite", fotos: "Fotos", stories: "Stories", outro: "Outro" };
const FS = { todo: "A fazer", pronta: "Arte pronta", postado: "Postado ✓" };
const fluxo = { on: false, sel: null, week: null, tasks: [], late: [], team: new Map(), thumbs: new Map(), gen: 0, cur: null, link: null };
const ymd = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const pymd = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const hojeStr = () => ymd(new Date());
function weekStart(d){ const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - x.getDay()); return x; }
const isLate = t => t.status !== "postado" && t.post_date < hojeStr();
const fdate = s => { const d = pymd(s); return d.getDate() + "/" + String(d.getMonth() + 1).padStart(2, "0"); };

async function loadFluxo(silent){
  if (!fluxo.on || !SB) return;
  if (Date.now() - fluxo.gen > 10 * 60e3){ fluxo.gen = Date.now(); await SB.rpc("fluxo_gerar", { dias: 14 }); }
  if (!fluxo.sel) fluxo.sel = hojeStr();
  fluxo.week = weekStart(pymd(fluxo.sel));
  const a = ymd(fluxo.week), b = ymd(addDays(fluxo.week, 6)), hoje = hojeStr();
  const [w, l, eq] = await Promise.all([
    SB.from("fluxo_tarefas").select("*").gte("post_date", a).lte("post_date", b).order("post_date").order("created_at"),
    SB.from("fluxo_tarefas").select("*").lt("post_date", hoje).neq("status", "postado").order("post_date").limit(60),
    fluxo.team.size ? Promise.resolve(null) : SB.rpc("fluxo_equipe")
  ]);
  if (w.error){ if (!silent) toast("Não deu para carregar o Fluxo" + errHint(w.error), 3800); return; }
  fluxo.tasks = w.data || []; fluxo.late = l.data || []; if (hoje >= a && hoje <= b) fluxo.hojeT = fluxo.tasks.filter(t => t.post_date === hoje);
  if (eq && eq.data) eq.data.forEach(p => fluxo.team.set(p.id, p.name || "Sem nome"));
  await loadThumbs(fluxo.tasks.concat(fluxo.late));
  renderFluxo(); updateFluxoBadge();
}
async function loadThumbs(list){
  const ids = [...new Set(list.map(t => t.pronta_id).filter(id => id && !fluxo.thumbs.has(id)))];
  if (!ids.length) return;
  const [r, c] = await Promise.all([SB.from("prontas").select("id,path").in("id", ids), SB.from("prontas").select("id,path").like("path", "%_sub_%").order("created_at", { ascending: false }).limit(400)]);
  if (r.error || !r.data.length) return;
  const por = new Map(); (c.data || []).forEach(x => { const k = subDe(x.path); if (k && !por.has(k)) por.set(k, x); });
  r.data.forEach(x => { let id = x.id; for (let n = 0; por.has(id) && n < 20; n++){ const y = por.get(id); x.path = y.path; id = y.id; } });
  const s = await SB.storage.from(PB).createSignedUrls(r.data.map(x => x.path), 6 * 3600);
  const byPath = new Map((s.data || []).map(u => [u.path, u.signedUrl]));
  r.data.forEach(x => fluxo.thumbs.set(x.id, { url: byPath.get(x.path), path: x.path }));
}
function updateFluxoBadge(){
  const hoje = hojeStr();
  const n = fluxo.late.length + fluxo.tasks.filter(t => t.post_date === hoje && t.status !== "postado").length;
  const bd = $("#fluxoBadge"); bd.textContent = n; bd.hidden = !n; renderHome();
}
function progEvent(dateStr){
  const d = pymd(dateStr), dw = d.getDay(), p = st.prog || { dias: [], extras: [] };
  const out = [];
  if (p.dias[dw] && p.dias[dw].h) out.push(p.dias[dw].h);
  (p.extras || []).filter(e => e.d === dw && e.n).forEach(e => out.push(e.n));
  return out.join(" • ");
}
const FICON = {
  convite: '<svg viewBox="0 0 24 24"><path d="M3 11v2a1 1 0 001 1h2l5 4V6L6 10H4a1 1 0 00-1 1z"/><path d="M15.5 8.5a5 5 0 010 7M18.5 5.5a9 9 0 010 13"/></svg>',
  fotos: '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="14" rx="3"/><circle cx="12" cy="13" r="3.5"/><path d="M8 6l1.5-2h5L16 6"/></svg>',
  stories: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" stroke-dasharray="3.5 2.5"/><path d="M10 8.5l5 3.5-5 3.5z"/></svg>',
  outro: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>'
};
const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
async function toggleDone(t){
  const done = t.status !== "postado";
  const ch = done ? { status: "postado", done_by: st.me.id, done_at: new Date().toISOString() }
                  : { status: t.pronta_id ? "pronta" : "todo", done_by: null, done_at: null };
  if (await patchTask(t, ch) && done) toast("Postado ✅");
}
function taskCard(t, showDate){
  const late = isLate(t), done = t.status === "postado";
  const c = document.createElement("div");
  c.className = "fcard" + (done ? " done" : "") + (late ? " late" : "");
  const th = t.pronta_id && fluxo.thumbs.get(t.pronta_id);
  c.innerHTML = '<div class="fic ' + (FICON[t.tipo] ? t.tipo : "outro") + '"></div><button class="ft"><b></b><small></small><span></span></button>' +
    '<button class="fcheck' + (done ? " on" : "") + '" aria-label="' + (done ? "Desmarcar postado" : "Marcar como postado") + '">' + CHECK + '</button>';
  const ic = c.querySelector(".fic");
  if (th && th.url){ ic.innerHTML = '<img alt="">'; ic.querySelector("img").src = th.url; } else ic.innerHTML = FICON[t.tipo] || FICON.outro;
  c.querySelector("b").textContent = t.titulo;
  const sub = [];
  if (showDate) sub.push("Era para " + fdate(t.post_date));
  if (t.detalhe) sub.push(t.detalhe);
  c.querySelector("small").textContent = sub.join(" • ") || FT[t.tipo] || "";
  const tags = c.querySelector(".ft span");
  if (late) tags.insertAdjacentHTML("beforeend", '<span class="ftag late">Atrasado</span> ');
  else if (t.status === "pronta") tags.insertAdjacentHTML("beforeend", '<span class="ftag pronta">Arte pronta</span> ');
  const resp = t.responsavel && fluxo.team.get(t.responsavel);
  if (resp){ const s = document.createElement("span"); s.className = "ftag who"; s.textContent = resp.split(/\s+/)[0]; tags.appendChild(s); }
  c.querySelector(".ft").addEventListener("click", () => openTask(t));
  c.querySelector(".fcheck").addEventListener("click", () => toggleDone(t));
  return c;
}
fluxo.showLate = false;
function renderFluxo(){
  if (!fluxo.week) return;
  const hoje = hojeStr(), sel = fluxo.sel || hoje;
  const ms = ["janeiro","fevereiro","março","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
  const a = fluxo.week, b = addDays(a, 6);
  $("#fMonth").textContent = a.getDate() + (a.getMonth() !== b.getMonth() ? " de " + ms[a.getMonth()] : "") + " a " + b.getDate() + " de " + ms[b.getMonth()];
  const strip = $("#fStrip"); strip.innerHTML = "";
  for (let i = 0; i < 7; i++){
    const d = addDays(a, i), ds = ymd(d), list = fluxo.tasks.filter(t => t.post_date === ds);
    const btn = document.createElement("button");
    btn.setAttribute("role", "tab"); btn.setAttribute("aria-selected", ds === sel);
    if (ds === hoje) btn.classList.add("today");
    btn.innerHTML = "<small>" + DIAS_CURTOS[d.getDay()] + "</small><b>" + d.getDate() + "</b>";
    if (list.length){
      const dot = document.createElement("span");
      dot.className = "dot " + (list.some(isLate) ? "late" : list.every(t => t.status === "postado") ? "ok" : "todo");
      btn.appendChild(dot);
    }
    btn.addEventListener("click", () => { fluxo.sel = ds; fluxo.showLate = false; renderFluxo(); });
    strip.appendChild(btn);
  }
  const lb = $("#fLateBtn");
  lb.hidden = !fluxo.late.length;
  lb.innerHTML = "<span>⚠️ " + fluxo.late.length + (fluxo.late.length === 1 ? " postagem atrasada" : " postagens atrasadas") + "</span><span>" + (fluxo.showLate ? "Fechar" : "Ver") + "</span>";
  const sd = pymd(sel);
  const list = fluxo.showLate ? fluxo.late : fluxo.tasks.filter(t => t.post_date === sel);
  $("#fDayName").textContent = fluxo.showLate ? "Atrasadas" : (sel === hoje ? "Hoje" : sel === ymd(addDays(new Date(), 1)) ? "Amanhã" : DIAS[sd.getDay()].split("-")[0]) + (fluxo.showLate ? "" : ", " + fdate(sel));
  const ev = fluxo.showLate ? "" : progEvent(sel);
  $("#fDayEv").textContent = fluxo.showLate ? "Toque no ✓ quando postar" : ev ? "Reunião: " + ev : "Sem reunião neste dia";
  const done = list.filter(t => t.status === "postado").length;
  $("#fCount").textContent = list.length ? done + "/" + list.length : "–";
  $("#fRing").style.strokeDashoffset = String(94.25 * (1 - (list.length ? done / list.length : 0)));
  const box = $("#fList"); box.innerHTML = "";
  if (!list.length) box.innerHTML = '<div class="fx-empty"><b>☕</b>Nada para postar neste dia.</div>';
  else if (done === list.length && !fluxo.showLate) box.insertAdjacentHTML("beforeend", '<div class="fx-empty" style="padding:14px"><b>🎉</b>Tudo postado!</div>');
  list.forEach(t => box.appendChild(taskCard(t, fluxo.showLate)));
  $("#fAdd").hidden = fluxo.showLate;
  $("#fToday").hidden = sel === hoje && !fluxo.showLate;
}
$("#fLateBtn").addEventListener("click", () => { fluxo.showLate = !fluxo.showLate; renderFluxo(); });
$("#fPrev").addEventListener("click", () => { fluxo.sel = ymd(addDays(pymd(fluxo.sel || hojeStr()), -7)); fluxo.showLate = false; loadFluxo(); });
$("#fNext").addEventListener("click", () => { fluxo.sel = ymd(addDays(pymd(fluxo.sel || hojeStr()), 7)); fluxo.showLate = false; loadFluxo(); });
$("#fToday").addEventListener("click", () => { fluxo.sel = hojeStr(); fluxo.showLate = false; loadFluxo(); });
$("#fAdd").addEventListener("click", () => openNew(fluxo.sel || hojeStr()));


/* tarefa aberta */
async function patchTask(t, ch){
  const r = await SB.from("fluxo_tarefas").update(ch).eq("id", t.id).select().single();
  if (r.error){ toast("Não deu para salvar" + errHint(r.error), 3600); return false; }
  Object.assign(t, r.data);
  [fluxo.tasks, fluxo.late, fluxo.hojeT || []].forEach(L => L.forEach(x => { if (x.id === t.id) Object.assign(x, r.data); }));
  fluxo.late = fluxo.late.filter(isLate);
  renderFluxo(); updateFluxoBadge(); return true;
}
function renderSheet(){
  const t = fluxo.cur; if (!t) return;
  $("#fsType").textContent = FT[t.tipo] || "Tarefa";
  $("#fsTitle").textContent = t.titulo;
  const sub = ["Postar em " + DIAS[pymd(t.post_date).getDay()] + " " + fdate(t.post_date)];
  if (t.event_date && t.event_date !== t.post_date) sub.push("reunião em " + fdate(t.event_date));
  if (t.detalhe) sub.push(t.detalhe);
  $("#fsSub").textContent = sub.join(" • ");
  const box = $("#fsStatus"); box.innerHTML = "";
  ["todo", "pronta", "postado"].forEach(s => {
    const b = document.createElement("button"); b.className = s; b.textContent = FS[s]; b.setAttribute("aria-pressed", t.status === s);
    b.addEventListener("click", async () => {
      const ch = { status: s };
      if (s === "postado"){ ch.done_by = st.me.id; ch.done_at = new Date().toISOString(); } else { ch.done_by = null; ch.done_at = null; }
      if (await patchTask(t, ch)){ renderSheet(); if (s === "postado") toast("Marcado como postado ✅"); }
    });
    box.appendChild(b);
  });
  $("#fsDone").textContent = t.status === "postado" && t.done_at ? "Postado por " + ((fluxo.team.get(t.done_by) || "alguém").split(/\s+/)[0]) + " em " + new Date(t.done_at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
  const ib = $("#fsImgBox"); ib.innerHTML = "";
  const th = t.pronta_id && fluxo.thumbs.get(t.pronta_id);
  if (th && th.url){
    ib.innerHTML = '<img alt="Arte ligada"><div class="row"><button class="btn small primary" data-a="sh">Compartilhar</button><button class="btn small" data-a="dl">Baixar</button><button class="btn small" data-a="un">Desligar</button></div>';
    ib.querySelector("img").src = th.url;
    let bCache = null; const getB = async () => { if (bCache) return bCache; const r = await SB.storage.from(PB).download(th.path); if (r.error) throw r.error; return bCache = r.data; };
    ib.querySelector('[data-a="sh"]').addEventListener("click", async () => {
      try{ const bl = await getB(); const f = new File([bl], "postagem.jpg", { type: "image/jpeg" });
        if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f] }); else await saveFile("postagem.jpg", bl);
      }catch(e){ if (e && e.name === "NotAllowedError") toast("Imagem pronta. Toque de novo em Compartilhar.", 3000); else if (e && e.name !== "AbortError") toast("Não deu para compartilhar. Use Baixar."); }
    });
    ib.querySelector('[data-a="dl"]').addEventListener("click", async () => { try{ await saveFile("postagem.jpg", await getB()); }catch(e){ toast("Não deu para baixar"); } });
    ib.querySelector('[data-a="un"]').addEventListener("click", async () => { if (await patchTask(t, { pronta_id: null, status: t.status === "pronta" ? "todo" : t.status })) renderSheet(); });
  } else ib.innerHTML = '<p class="muted" style="margin:0">Nenhuma arte ligada ainda.</p>';
  $("#fsMake").textContent = t.tipo === "convite" ? "Fazer o convite na Arte do dia" : "Fazer a montagem agora";
  const sel = $("#fsResp"); sel.innerHTML = '<option value="">Ninguém</option>';
  fluxo.team.forEach((n, id) => { const o = document.createElement("option"); o.value = id; o.textContent = n; sel.appendChild(o); });
  sel.value = t.responsavel || "";
  $("#fsNota").value = t.nota || "";
  $("#fsPickGrid").hidden = true;
}
function openTask(t){ fluxo.cur = t; renderSheet(); $("#fSheet").classList.add("on"); }
function closeSheet(){
  const t = fluxo.cur; $("#fSheet").classList.remove("on");
  if (t && ($("#fsNota").value || "") !== (t.nota || "")) patchTask(t, { nota: $("#fsNota").value });
  fluxo.cur = null;
}
$("#fsClose").addEventListener("click", closeSheet);
$("#fsOk").addEventListener("click", closeSheet);
$("#fsResp").addEventListener("change", e => { if (fluxo.cur) patchTask(fluxo.cur, { responsavel: e.target.value || null }); });
armButton($("#fsDel"), "Apagar tarefa", async () => {
  const t = fluxo.cur; if (!t) return;
  const r = await SB.from("fluxo_tarefas").delete().eq("id", t.id);
  if (r.error) return toast("Não deu para apagar" + errHint(r.error));
  fluxo.tasks = fluxo.tasks.filter(x => x.id !== t.id); fluxo.late = fluxo.late.filter(x => x.id !== t.id);
  fluxo.cur = null; $("#fSheet").classList.remove("on"); renderFluxo(); updateFluxoBadge(); toast("Tarefa apagada");
});
$("#fsDel").innerHTML = '<svg class="i"><use href="#i-trash"/></svg>Apagar tarefa';
$("#fsMake").addEventListener("click", () => {
  const t = fluxo.cur; if (!t) return;
  fluxo.link = { id: t.id, titulo: t.titulo };
  $("#fSheet").classList.remove("on");
  if (t.tipo === "convite" && t.event_date){
    $('nav.top [data-view="arte"]').click();
    const dw = pymd(t.event_date).getDay(), m = /^convite:([^:]+):/.exec(t.chave || "");
    const ex = m && (st.prog.extras || []).find(e => e.id === m[1]);
    if (ex){ art.day = dw; applyExtra(ex); } else applyDay(dw, true);
  } else $('nav.top [data-view="mont"]').click();
  showLink();
});
function showLink(){
  const v = curView(), on = fluxo.link && (v === "arte" || v === "mont");
  $("#fLink").hidden = !on;
  if (on) $("#fLinkTxt").textContent = "🔗 Para o Fluxo: " + fluxo.link.titulo;
}
$("#fLinkX").addEventListener("click", () => { fluxo.link = null; showLink(); });
async function linkPronta(prontaId){
  if (!fluxo.link) return;
  const id = fluxo.link.id; fluxo.link = null; showLink();
  const r = await SB.from("fluxo_tarefas").select("*").eq("id", id).maybeSingle();
  if (!r.data) return;
  const t = r.data, ch = { pronta_id: prontaId };
  if (t.status === "todo") ch.status = "pronta";
  const u = await SB.from("fluxo_tarefas").update(ch).eq("id", id);
  if (!u.error) toast("Ligada ao Fluxo: " + t.titulo + " ✅", 3200);
  loadFluxo(true);
}
$("#fsPick").addEventListener("click", async () => {
  const g = $("#fsPickGrid");
  if (!g.hidden){ g.hidden = true; return; }
  g.hidden = false; g.innerHTML = '<p class="muted">Carregando…</p>';
  const r = await SB.from("prontas").select("id,path,kind,created_at").gte("created_at", new Date(Date.now() - 4 * 864e5).toISOString()).order("created_at", { ascending: false }).limit(40);
  if (r.error || !r.data.length){ g.innerHTML = '<p class="muted">Nenhuma pronta nos últimos dias.</p>'; return; }
  const s = await SB.storage.from(PB).createSignedUrls(r.data.map(x => x.path), 3600);
  const byPath = new Map((s.data || []).map(u => [u.path, u.signedUrl]));
  g.innerHTML = "";
  r.data.forEach(x => {
    const b = document.createElement("button"); b.innerHTML = '<img alt="" loading="lazy">'; b.querySelector("img").src = byPath.get(x.path) || "";
    b.addEventListener("click", async () => {
      fluxo.thumbs.set(x.id, { url: byPath.get(x.path), path: x.path });
      const t = fluxo.cur; if (!t) return;
      if (await patchTask(t, Object.assign({ pronta_id: x.id }, t.status === "todo" ? { status: "pronta" } : {}))) renderSheet();
    });
    g.appendChild(b);
  });
});

/* nova tarefa */
function openNew(ds){ $("#fnTitle").value = ""; $("#fnDet").value = ""; $("#fnType").value = "outro"; $("#fnDate").value = ds || hojeStr(); $("#fNew").classList.add("on"); setTimeout(() => $("#fnTitle").focus(), 50); }
$("#fnCancel").addEventListener("click", () => $("#fNew").classList.remove("on"));
$("#fnSave").addEventListener("click", async () => {
  const titulo = $("#fnTitle").value.trim(); if (!titulo) return toast("Escreva o que é a tarefa");
  const post_date = $("#fnDate").value || hojeStr(), tipo = $("#fnType").value;
  const r = await SB.from("fluxo_tarefas").insert({ titulo, tipo, post_date, event_date: tipo === "convite" ? ymd(addDays(pymd(post_date), 1)) : post_date, detalhe: $("#fnDet").value.trim() || null });
  if (r.error) return toast("Não deu para criar" + errHint(r.error), 3600);
  $("#fNew").classList.remove("on"); toast("Tarefa criada"); loadFluxo();
});

/* notificações */
const b64u = s => { const p = "=".repeat((4 - s.length % 4) % 4), b = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, c => c.charCodeAt(0)); };
async function pushState(){
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "sem";
  if (Notification.permission === "denied") return "negado";
  try{ const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); return sub ? "on" : "off"; }catch(e){ return "off"; }
}
async function renderNotif(){
  const box = $("#fNotif"), s = await pushState();
  box.innerHTML = "";
  const txt = document.createElement("span");
  const btn = document.createElement("button"); btn.className = "btn small";
  if (s === "sem"){ txt.textContent = "🔕 Este navegador não recebe notificações. No iPhone, instale o app na tela inicial primeiro."; box.append(txt); return; }
  if (s === "negado"){ txt.textContent = "🔕 Notificações bloqueadas. Libere em Configurações do site > Notificações."; box.append(txt); return; }
  if (s === "on"){
    txt.textContent = "🔔 Avisos ligados (9h).";
    btn.textContent = "Testar agora"; btn.addEventListener("click", testPush);
    const off = document.createElement("button"); off.className = "btn small"; off.textContent = "Desligar";
    off.addEventListener("click", async () => {
      try{ const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription(); if (sub){ await SB.from("push_subs").delete().eq("endpoint", sub.endpoint); await sub.unsubscribe(); } }catch(e){}
      renderNotif();
    });
    box.append(txt, btn, off);
  } else {
    txt.textContent = "Aviso no celular todo dia às 9h.";
    btn.className = "btn small primary"; btn.textContent = "🔔 Ativar avisos"; btn.addEventListener("click", enablePush);
    box.append(btn, txt);
  }
}
async function enablePush(){
  try{
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return renderNotif();
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(VAPID_PUBLIC) });
    const j = sub.toJSON();
    const r = await SB.from("push_subs").upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, user_id: st.me.id }, { onConflict: "endpoint" });
    if (r.error) throw r.error;
    toast("Avisos ligados ✅"); renderNotif();
  }catch(e){ toast("Não deu para ligar os avisos" + errHint(e), 4000); renderNotif(); }
}
async function testPush(){
  toast("Enviando teste…");
  try{
    const r = await SB.functions.invoke("fluxo-notificar", { body: { teste: true } });
    if (r.error) throw r.error;
    const d = r.data || {};
    toast(d.enviado ? "Teste enviado! Deve chegar em segundos." : "A função respondeu, mas nenhum celular recebeu" + (d.falhas && d.falhas.length ? " (" + d.falhas[0] + ")" : ""), 4200);
  }catch(e){ toast("A função de aviso ainda não está publicada no Supabase (veja o guia).", 4500); }
}
if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("message", e => { if (e.data && e.data.abrir === "fluxo" && fluxo.on) $('nav.top [data-view="fluxo"]').click(); });

function setFluxoAccess(on){
  fluxo.on = on;
  $("#fluxoTab").hidden = !on; document.body.classList.toggle("semfluxo", !on);
  if (!on) return;
  loadFluxo(true); renderNotif();
  if (/[?&]aba=fluxo/.test(location.search)){ $('nav.top [data-view="fluxo"]').click(); history.replaceState(null, "", location.pathname); }
}

/* ---------- Pôster em folhas ---------- */
const PZ_PAPERS = { A4: [210, 297], A3: [297, 420], Oficio: [216, 330] };
const pz = { img: null, name: "poster", paper: LS.get("pzPaper", "A4"), ori: LS.get("pzOri", "auto"), cols: 3, margin: 6, over: 8, marks: true, labels: true, fill: LS.get("pzFill", true), zoom: 1, ox: 0, oy: 0 };
async function pzLoadFile(file){
  const im = await decodeFile(file);
  const w = im.naturalWidth || im.width, h = im.naturalHeight || im.height, s = Math.min(1, 7000 / Math.max(w, h));
  const c = document.createElement("canvas"); c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
  return c;
}
function pzLayout(ori){
  if (!pz.img) return null;
  let [pw, ph] = PZ_PAPERS[pz.paper];
  if (ori === "deitada") [pw, ph] = [ph, pw];
  const m = pz.margin, ov = Math.min(pz.over, 40), aw = pw - 2 * m, ah = ph - 2 * m;
  const W = pz.cols * aw - (pz.cols - 1) * ov, H = W * pz.img.height / pz.img.width;
  const rows = Math.max(1, Math.ceil((H - ov) / (ah - ov) - 1e-6));
  const gw = pz.cols * aw - (pz.cols - 1) * ov, gh = rows * ah - (rows - 1) * ov;
  const L = { pw, ph, m, ov, aw, ah, W, H, gw, gh, cols: pz.cols, rows, pages: pz.cols * rows, ori };
  L.rect = pzRect(L); return L;
}
// onde a imagem fica sobre as folhas (em mm). Com "preencher", cobre todas as folhas e dá para arrastar e dar zoom.
function pzRect(L){
  if (!pz.fill) return { x: 0, y: 0, w: L.W, h: L.H };
  const ar = pz.img.width / pz.img.height, w = Math.max(L.gw, L.gh * ar) * pz.zoom, h = w / ar;
  const cx = (L.gw - w) / 2, cy = (L.gh - h) / 2;
  const x = Math.max(L.gw - w, Math.min(0, cx + pz.ox)), y = Math.max(L.gh - h, Math.min(0, cy + pz.oy));
  pz.ox = x - cx; pz.oy = y - cy;
  return { x, y, w, h };
}
function pzBest(){
  if (pz.ori !== "auto") return pzLayout(pz.ori);
  const a = pzLayout("em pé"), b = pzLayout("deitada");
  return a && b && b.pages < a.pages ? b : a;
}
function renderPoster(){
  const cv = $("#pzPv"), ctx = cv.getContext("2d"), L = pzBest();
  if (!L){
    cv.width = 900; cv.height = 1200; ctx.fillStyle = "#1b1b1e"; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = "rgba(255,255,255,.5)"; ctx.font = "700 40px Archivo, sans-serif"; ctx.textAlign = "center"; ctx.fillText("Escolha a imagem do pôster", 450, 600);
    $("#pzSum").textContent = ""; $("#pzSize").textContent = ""; $("#pzQual").textContent = ""; return;
  }
  const gw = L.cols * L.aw - (L.cols - 1) * L.ov, gh = L.rows * L.ah - (L.rows - 1) * L.ov;
  const sc = Math.min(900 / gw, 1200 / gh);
  cv.width = Math.round(gw * sc); cv.height = Math.round(gh * sc);
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.drawImage(pz.img, L.rect.x * sc, L.rect.y * sc, L.rect.w * sc, L.rect.h * sc); pzScale = sc;
  ctx.lineWidth = 2; ctx.font = "800 " + Math.max(14, Math.round(Math.min(L.aw, L.ah) * sc / 7)) + "px Archivo, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  for (let r = 0; r < L.rows; r++) for (let c = 0; c < L.cols; c++){
    const x = c * (L.aw - L.ov) * sc, y = r * (L.ah - L.ov) * sc, w = L.aw * sc, h = L.ah * sc;
    ctx.fillStyle = (r + c) % 2 ? "rgba(235,91,2,.10)" : "rgba(43,124,255,.10)"; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = "rgba(235,91,2,.95)"; ctx.setLineDash([10, 6]); ctx.strokeRect(x + 1, y + 1, w - 2, h - 2); ctx.setLineDash([]);
    const lb = String.fromCharCode(65 + r) + (c + 1);
    ctx.fillStyle = "rgba(0,0,0,.55)"; ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) * .16, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.fillText(lb, x + w / 2, y + h / 2);
  }
  const cm = v => (v / 10).toFixed(v < 1000 ? 1 : 0).replace(".", ",");
  $("#pzSum").textContent = L.pages + " folhas " + pz.paper.replace("Oficio", "Ofício") + " " + (L.ori === "deitada" ? "deitadas" : "em pé") + " (" + L.cols + " × " + L.rows + ") • " + cm(L.W) + " × " + cm(L.H) + " cm";
  $("#pzSize").textContent = "Pôster montado: " + cm(L.W) + " × " + cm(L.H) + " cm";
  const dpi = pz.img.width / (L.rect.w / 25.4);
  $("#pzQual").textContent = "Qualidade da impressão: " + (dpi >= 150 ? "ótima" : dpi >= 90 ? "boa" : dpi >= 50 ? "razoável, pode ficar um pouco borrado de perto" : "baixa, a imagem é pequena para esse tamanho") + " (" + Math.round(dpi) + " dpi)";
}
function renderPosterChips(){
  chipGroup($("#pzPaper"), [["A4", "A4"], ["A3", "A3"], ["Oficio", "Ofício"]], () => pz.paper, v => { pz.paper = v; LS.set("pzPaper", v); }, renderPoster);
  chipGroup($("#pzOri"), [["auto", "Automático"], ["em pé", "Em pé"], ["deitada", "Deitada"]], () => pz.ori, v => { pz.ori = v; LS.set("pzOri", v); }, renderPoster);
  const box = $("#pzOpts"); box.innerHTML = "";
  [["marks", "Marcas de corte"], ["labels", "Número em cada folha"]].forEach(([k, n]) => {
    const b = document.createElement("button"); b.className = "chip txt"; b.setAttribute("aria-pressed", pz[k]); b.textContent = n;
    b.addEventListener("click", () => { pz[k] = !pz[k]; renderPosterChips(); });
    box.appendChild(b);
  });
}
let pzScale = 1;
function syncPzZoom(){ const z = $("#pzZoom"); if (z){ z.value = Math.round(pz.zoom * 100); $("#pzZoomV").textContent = Math.round(pz.zoom * 100) + "%"; } }
bindRange("pzZoom", v => v + "%", v => { pz.zoom = v / 100; renderPoster(); });
$("#pzFill").checked = pz.fill;
$("#pzFill").addEventListener("change", e => { pz.fill = e.target.checked; LS.set("pzFill", pz.fill); renderPoster(); });
(() => {
  const cvp = $("#pzPv"); let d = null; cvp.style.touchAction = "none"; cvp.style.cursor = "grab";
  cvp.addEventListener("pointerdown", e => { if (!pz.img || !pz.fill) return; d = { x: e.clientX, y: e.clientY }; try{ cvp.setPointerCapture(e.pointerId); }catch(_){} cvp.style.cursor = "grabbing"; });
  cvp.addEventListener("pointermove", e => { if (!d) return; const r = cvp.getBoundingClientRect(), k = cvp.width / r.width / pzScale; pz.ox += (e.clientX - d.x) * k; pz.oy += (e.clientY - d.y) * k; d = { x: e.clientX, y: e.clientY }; renderPoster(); });
  const up = () => { d = null; cvp.style.cursor = "grab"; }; cvp.addEventListener("pointerup", up); cvp.addEventListener("pointercancel", up);
  cvp.addEventListener("wheel", e => { if (!pz.img || !pz.fill) return; e.preventDefault(); pz.zoom = Math.max(1, Math.min(4, pz.zoom * (e.deltaY < 0 ? 1.06 : 1 / 1.06))); syncPzZoom(); renderPoster(); }, { passive: false });
})();
bindRange("pzCols", v => v, v => { pz.cols = v; renderPoster(); });
bindRange("pzMargin", v => v + " mm", v => { pz.margin = v; renderPoster(); });
bindRange("pzOver", v => v + " mm", v => { pz.over = v; renderPoster(); });
$("#pzIn").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try{ toast("Abrindo imagem…"); pz.img = await pzLoadFile(f); pz.zoom = 1; pz.ox = pz.oy = 0; syncPzZoom(); pz.name = (f.name || "poster").replace(/\.[^.]+$/, ""); $("#pzPick").hidden = true; renderPoster(); }
  catch(err){ toast("Não deu para abrir essa imagem"); }
});
$("#pzPronta").addEventListener("click", async () => {
  const g = $("#pzPick");
  if (!g.hidden){ g.hidden = true; return; }
  if (!SB || !st.me) return toast("Entre na sua conta primeiro");
  g.hidden = false; g.innerHTML = '<p class="muted">Carregando…</p>';
  const r = await SB.from("prontas").select("id,path,created_at").order("created_at", { ascending: false }).limit(40);
  if (r.error || !r.data.length){ g.innerHTML = '<p class="muted">Nenhuma pronta ainda.</p>'; return; }
  const s = await SB.storage.from(PB).createSignedUrls(r.data.map(x => x.path), 3600);
  const byPath = new Map((s.data || []).map(u => [u.path, u.signedUrl]));
  g.innerHTML = "";
  r.data.forEach(x => {
    const b = document.createElement("button"); b.innerHTML = '<img alt="" loading="lazy">'; b.querySelector("img").src = byPath.get(x.path) || "";
    b.addEventListener("click", async () => {
      try{ const d = await SB.storage.from(PB).download(x.path); if (d.error) throw d.error;
        pz.img = await pzLoadFile(d.data); pz.zoom = 1; pz.ox = pz.oy = 0; syncPzZoom(); pz.name = "poster-pronta"; g.hidden = true; renderPoster(); }
      catch(e){ toast("Não deu para abrir essa pronta"); }
    });
    g.appendChild(b);
  });
});
let jsPdfLoad = null;
function loadJsPdf(){
  if (window.jspdf) return Promise.resolve();
  if (!jsPdfLoad) jsPdfLoad = new Promise((res, rej) => {
    const s = document.createElement("script"); s.src = "lib/jspdf.umd.min.js";
    s.onload = res; s.onerror = () => { jsPdfLoad = null; rej(new Error("Sem internet para gerar o PDF")); }; document.head.appendChild(s);
  });
  return jsPdfLoad;
}
async function buildPosterPdf(){
  const L = pzBest(); if (!L) throw new Error("Escolha a imagem primeiro");
  await loadJsPdf();
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: L.ori === "deitada" ? "landscape" : "portrait", unit: "mm", format: [Math.min(L.pw, L.ph), Math.max(L.pw, L.ph)] });
  const pxmm = pz.img.width / L.rect.w, ppm = Math.min(pxmm, 8);
  const tile = document.createElement("canvas"), tc = tile.getContext("2d");
  tile.width = Math.round(L.aw * ppm); tile.height = Math.round(L.ah * ppm);
  let first = true;
  for (let r = 0; r < L.rows; r++) for (let c = 0; c < L.cols; c++){
    if (!first) doc.addPage(); first = false;
    const x0 = c * (L.aw - L.ov) - L.rect.x, y0 = r * (L.ah - L.ov) - L.rect.y;
    tc.fillStyle = "#ffffff"; tc.fillRect(0, 0, tile.width, tile.height);
    tc.imageSmoothingQuality = "high";
    tc.drawImage(pz.img, x0 * pxmm, y0 * pxmm, L.aw * pxmm, L.ah * pxmm, 0, 0, tile.width, tile.height);
    doc.addImage(tile.toDataURL("image/jpeg", .92), "JPEG", L.m, L.m, L.aw, L.ah, undefined, "FAST");
    if (pz.marks && L.m >= 3){
      doc.setDrawColor(120); doc.setLineWidth(.2);
      const k = Math.min(L.m - 1, 5), X = [L.m, L.m + L.aw], Y = [L.m, L.m + L.ah];
      X.forEach(x => Y.forEach(y => {
        doc.line(x, y < L.ph / 2 ? y - k : y + 1, x, y < L.ph / 2 ? y - 1 : y + k);
        doc.line(x < L.pw / 2 ? x - k : x + 1, y, x < L.pw / 2 ? x - 1 : x + k, y);
      }));
    }
    if (pz.labels && L.m >= 3){
      doc.setFontSize(7); doc.setTextColor(110);
      doc.text("Folha " + String.fromCharCode(65 + r) + (c + 1) + "  (linha " + (r + 1) + ", coluna " + (c + 1) + " de " + L.rows + "×" + L.cols + ")", L.m, L.ph - Math.max(1, L.m / 2 - 1));
    }
  }
  return doc.output("blob");
}
$("#pzGo").addEventListener("click", async () => {
  if (!pz.img) return toast("Escolha a imagem primeiro");
  const btn = $("#pzGo"); btn.disabled = true; const old = btn.innerHTML; btn.textContent = "Gerando PDF…";
  try{
    const blob = await buildPosterPdf(), L = pzBest();
    const name = (pz.name || "poster") + "-" + L.cols + "x" + L.rows + "-" + pz.paper + ".pdf";
    const f = new File([blob], name, { type: "application/pdf" });
    if (navigator.canShare && navigator.canShare({ files: [f] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)){
      try{ await navigator.share({ files: [f] }); }catch(e){ if (e && e.name !== "AbortError") await saveFile(name, blob); }
    } else await saveFile(name, blob);
    toast("PDF pronto: " + L.pages + " folhas ✅", 3200);
  }catch(e){ toast("Não deu para gerar o PDF" + errHint(e), 3800); }
  finally{ btn.disabled = false; btn.innerHTML = old; }
});
window.__buildPosterPdf = buildPosterPdf;

/* ---------- Init ---------- */
buildSliders(); renderFormats(); renderLayoutChips(); renderTray(); renderLyEditor(); syncAdjUI(); syncTxUI();
renderArtFmts(); renderArtChips(); renderArtLogoChips(); renderProg(); applyDay(art.day, false); renderDoneFilter(); renderDone(); renderPresets(); renderSaved();
setLogos([]); setLayouts([]); applyCfg();
draw();
restoreSession();
if (document.fonts && document.fonts.load){ Promise.all([document.fonts.load("600 34px Archivo"), document.fonts.load("500 30px Archivo"), document.fonts.load("600 40px Oswald")]).then(() => { draw(); drawArt(); }).catch(() => {}); }

/* ---------- Visual novo: início, barra, editor ---------- */
const calm = window.matchMedia ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
const PARENT = { lib: "more", painel: "more", poster: "home", arte: "arte" };
function goView(v){ const b = $('nav.top [data-view="' + v + '"]'); if (b) b.click(); }
function viewChanged(v){
  document.body.dataset.v = v; document.body.classList.toggle("ed", v === "mont" || v === "arte");
  $$("nav.top [data-view]").forEach(b => b.setAttribute("aria-current", b.dataset.view === (b.id === "tabArte" ? v : PARENT[v] || v)));
  plusMenu(false); updateAddBtn(); if (v === "home") renderHome();
  LS.set("aba", { v, t: Date.now() });
}
function plusMenu(on){ $("#veil").classList.toggle("on", on); $("#plusBtn").setAttribute("aria-expanded", on); }
$("#plusBtn").addEventListener("click", () => plusMenu(!$("#veil").classList.contains("on")));
$("#veil").addEventListener("click", e => { if (e.target.id === "veil") plusMenu(false); });
document.addEventListener("keydown", e => { if (e.key === "Escape") plusMenu(false); });
document.addEventListener("click", e => {
  const b = e.target.closest && e.target.closest("[data-go]"); if (!b) return;
  goView(b.dataset.go);
  if (b.dataset.to){ const p = document.getElementById(b.dataset.to); if (p) setTimeout(() => p.scrollIntoView({ block: "start" }), 30); }
});
$$(".grip").forEach(g => {
  let y0 = null, moved = false;
  const pn = g.closest(".panel");
  g.addEventListener("pointerdown", e => { y0 = e.clientY; moved = false; try{ g.setPointerCapture(e.pointerId); }catch(_){} });
  g.addEventListener("pointermove", e => { if (y0 === null) return; const d = e.clientY - y0; if (Math.abs(d) > 24){ moved = true; pn.classList.toggle("tall", d < 0); y0 = e.clientY; } });
  g.addEventListener("pointerup", () => { y0 = null; });
  g.addEventListener("click", () => { if (!moved) pn.classList.toggle("tall"); });
});
$$("#aSeg button").forEach((b, i) => b.addEventListener("click", () => {
  $("#aSeg").style.setProperty("--n", i);
  $$("#aSeg button").forEach(x => x.setAttribute("aria-selected", x === b));
  $$(".apane").forEach(p => p.classList.toggle("on", p.id === b.dataset.apane));
  $("#v-arte .pbox").scrollTop = 0;
  if (b.dataset.layer){ art.layer = b.dataset.layer; renderLayers(); drawArt(); }
}));
/* início */
var homeRaf = 0; // usado antes desta linha na abertura
function renderHome(){ cancelAnimationFrame(homeRaf); homeRaf = requestAnimationFrame(renderHomeNow); }
let nowAct = null;
function renderHomeNow(){
  if (document.body.dataset.v !== "home") return;
  const t = fluxo.on ? (fluxo.hojeT || []).find(x => x.status !== "postado") : null;
  const setPic = u => { const p = $("#nowPic"); p.textContent = ""; if (u){ const im = document.createElement("img"); im.alt = ""; im.onerror = () => { im.remove(); $("#nowIc").content && p.appendChild($("#nowIc").content.cloneNode(true)); }; im.src = u; p.appendChild(im); } else p.appendChild($("#nowIc").content.cloneNode(true)); };
  const igreja = $("#bgPrev").hidden ? "" : $("#bgPrev").src;
  if (t){
    const th = t.pronta_id && fluxo.thumbs.get(t.pronta_id);
    $("#nowS").textContent = "Postar hoje" + (t.detalhe ? " • " + t.detalhe : ""); $("#nowT").textContent = t.titulo; $("#nowG").textContent = t.pronta_id ? "Ver e postar" : "Fazer agora";
    setPic((th && th.url) || (t.tipo === "convite" ? igreja : "")); nowAct = () => { goView("fluxo"); openTask(t); };
  } else if (st.photos.length){
    $("#nowS").textContent = st.photos.length + (st.photos.length === 1 ? " foto aberta" : " fotos abertas"); $("#nowT").textContent = "Continuar a montagem"; $("#nowG").textContent = "Continuar";
    setPic(st.photos[0].thumb); nowAct = () => goView("mont");
  } else {
    $("#nowS").textContent = fluxo.on && fluxo.hojeT ? "Tudo postado hoje" : "Comece por aqui"; $("#nowT").textContent = "Montar fotos do culto"; $("#nowG").textContent = "Começar";
    setPic(""); nowAct = () => goView("mont");
  }
  const m = $$("#v-home .mini i"), th = st.photos.slice(0, 2).map(p => p.thumb); const pr = done.items.filter(i => i.url);
  m.forEach((e, i) => { const u = th[i] || (pr[i] && pr[i].url); e.style.backgroundImage = u ? 'url("' + u.replace(/["\\]/g, "") + '")' : ""; });
  $("#tileIgreja").style.backgroundImage = igreja ? 'url("' + igreja.replace(/["\\]/g, "") + '")' : "";
  const hj = done.items.filter(i => dayKey(i.created_at) === dayKey(Date.now())).length; $("#nDone").textContent = hj || "";
  $("#nDoneD").textContent = hj ? "Feitas hoje" : "Baixar e enviar";
  renderFilm([...new Set(pr.slice(0, 8).map(i => i.url).concat(st.photos.slice(0, 8).map(p => p.thumb), igreja || []))].slice(0, 8));
  const row = $("#hLast"); row.textContent = ""; $("#hLastSec").hidden = row.hidden = !pr.length;
  pr.slice(0, 10).forEach(it => { const b = document.createElement("button"), im = document.createElement("img"); im.alt = "Montagem pronta"; im.loading = "lazy"; im.src = it.url; b.appendChild(im); b.addEventListener("click", () => openViewer(done.items.indexOf(it))); row.appendChild(b); });
}
/* painel do topo: as fotos da própria igreja passando devagar */
let filmKey = null;
function renderFilm(urls){
  const key = urls.map(u => u.split("?")[0].slice(-60)).join("|"); if (key === filmKey) return; filmKey = key;
  const ic = [["", "i-photo"], ["b", "i-art"], ["c", "i-grid"], ["", "i-star"], ["b", "i-church"], ["c", "i-photo"]];
  $$("#film > div").forEach((col, k) => {
    col.textContent = ""; const mine = urls.filter((_, i) => i % 2 === k), tiles = [];
    for (let i = 0; i < Math.max(5, mine.length); i++) tiles.push({ u: mine.length ? mine[i % mine.length] : "", c: ic[(i * 2 + k) % 6] });
    if (mine.length && mine.length < 3) tiles.forEach((t, i) => { if (i % 2) t.u = ""; });
    tiles.concat(tiles).forEach(t => {
      const e = document.createElement("i"), icon = () => { e.className = t.c[0]; e.innerHTML = '<svg class="i"><use href="#' + t.c[1] + '"/></svg>'; };
      if (t.u){ const im = document.createElement("img"); im.alt = ""; im.decoding = "async"; im.onerror = icon; im.src = t.u; e.appendChild(im); } else icon();
      col.appendChild(e);
    });
  });
}
$("#hNow").addEventListener("click", () => { if (nowAct) nowAct(); else goView("mont"); });
/* animações */
$("#tray").addEventListener("click", e => {
  const b = e.target.closest(".thumb"); if (!b || calm.matches || !b.animate) return;
  const c = cells()[st.sel], cv = $("#pv"), r = cv.getBoundingClientRect(), a = b.getBoundingClientRect(); if (!c || !r.width) return;
  const k = r.width / cv.width, w = c.w * k, h = c.h * k, x = r.left + c.x * k, y = r.top + c.y * k, f = document.createElement("div");
  f.className = "fly"; f.style.cssText = "left:" + a.left + "px;top:" + a.top + "px;width:" + a.width + "px;height:" + a.height + "px"; f.style.backgroundImage = 'url("' + b.querySelector("img").src + '")'; document.body.appendChild(f);
  f.animate([{ transform: "none", opacity: 1 }, { transform: "translate(" + (x + w / 2 - a.left - a.width / 2) + "px," + (y + h / 2 - a.top - a.height / 2) + "px) scale(" + Math.min(w / a.width, h / a.height) + ")", opacity: .5 }], { duration: 300, easing: "cubic-bezier(.3,.7,.2,1)" }).onfinish = () => f.remove();
}, true);
["layoutChips", "fmtChips"].forEach(id => $("#" + id).addEventListener("click", () => { const c = $("#pv"); c.classList.remove("pulse"); void c.offsetWidth; c.classList.add("pulse"); }));
function party(){
  if (calm.matches || !document.body.animate) return;
  const W = innerWidth, H = innerHeight;
  for (let i = 0; i < 32; i++){
    const e = document.createElement("i"); e.className = "conf"; e.style.cssText = "left:" + W / 2 + "px;top:" + H * .5 + "px;background:" + ["#ff5a00", "#ffc53d", "#17120e", "#fff"][i % 4]; document.body.appendChild(e);
    const x = (Math.random() - .5) * Math.min(W, 700) * 1.1, y = -120 - Math.random() * 240;
    e.animate([{ transform: "none" }, { transform: "translate(" + x * .7 + "px," + y + "px) rotate(200deg)", offset: .4 }, { transform: "translate(" + x + "px," + H * .6 + "px) rotate(640deg)" }], { duration: 1300 + Math.random() * 500, easing: "cubic-bezier(.1,.8,.3,1)" }).onfinish = () => e.remove();
  }
}
let okUrl = "";
function showOk(blob, titulo, kind){
  if (okUrl) URL.revokeObjectURL(okUrl); okUrl = URL.createObjectURL(blob);
  $("#okImg").src = okUrl; $("#okT").textContent = titulo; $("#okMore").textContent = kind === "art" ? "Continuar na arte" : "Fazer outra montagem";
  $("#okSheet").classList.add("on"); party();
}
$("#okSee").addEventListener("click", () => { $("#okSheet").classList.remove("on"); goView("done"); });
$("#okMore").addEventListener("click", () => $("#okSheet").classList.remove("on"));
$("#okSheet").addEventListener("click", e => { if (e.target.id === "okSheet") $("#okSheet").classList.remove("on"); });

/* ---------- Arte: a IA acha os textos e a igreja passa para trás deles ---------- */
art.els = null; art.fmask = null; art.foff = []; art.imgVer = 0; art.pick = false; art.auto = LS.get("frAuto", true); art.det = null; art.detP = null; art.detErr = "";
function frOn(){ return art.auto && !art.flat && art.img && art.bg && art.church !== "nao" && art.chOp; }
function autoFront(){
  if (!frOn() || curView() !== "arte" || art.detP) return;
  if (art.det && art.det.img === art.img && art.det.ver === art.imgVer) return;
  const img = art.img, ver = art.imgVer; art.det = { img, ver }; art.els = null; art.detErr = "";
  art.detP = (async () => {
    try{
      await new Promise(r => setTimeout(r, 60));
      const m = await import("./ia/titulo.js"), els = await m.achar(img);
      if (art.img !== img || art.imgVer !== ver) return;
      (art.foff || []).forEach(i => { if (els[i]) els[i].on = false; }); art.els = els;
    }catch(e){ console.warn("texto da arte", e); if (art.det && art.det.img === img) art.detErr = isNet(e) ? "net" : "ap"; }
  })();
  syncFront();
  art.detP.then(() => { art.detP = null; syncFront(); drawArt(); });
}
window.addEventListener("online", () => { if (art.detErr === "net"){ art.det = null; autoFront(); } });
var frTmp = null;
function drawFront(ctx, preview){
  if (!frOn()) return;
  const t = artXf(); ctx.save(); ctx.imageSmoothingQuality = "high";
  (art.els || []).forEach(e => { if (e.on) ctx.drawImage(e.cv, t.x + e.x * t.sc, t.y + e.y * t.sc, e.w * t.sc, e.h * t.sc); });
  if (art.fmask){
    if (!frTmp) frTmp = document.createElement("canvas"); frTmp.width = art.img.width; frTmp.height = art.img.height;
    const x = frTmp.getContext("2d"); x.drawImage(art.fmask, 0, 0); x.globalCompositeOperation = "source-in"; x.drawImage(art.img, 0, 0); x.globalCompositeOperation = "source-over";
    ctx.drawImage(frTmp, t.x, t.y, art.img.width * t.sc, art.img.height * t.sc);
  }
  if (preview && art.pick){
    const k = Math.min(art.fmt.w, art.fmt.h) / 1080; ctx.lineWidth = 5 * k; ctx.lineJoin = "round";
    (art.els || []).forEach(e => { ctx.strokeStyle = e.on ? "#ffc53d" : "rgba(255,255,255,.75)"; ctx.setLineDash(e.on ? [] : [14 * k, 10 * k]); ctx.strokeRect(t.x + e.x * t.sc, t.y + e.y * t.sc, e.w * t.sc, e.h * t.sc); });
  }
  ctx.restore();
}
var frG = null;
function frDown(p, id){ if (!frG) frG = { id, p0: p, last: p, mov: false }; }
function frMove(p, id){
  if (!frG || frG.id !== id) return; const lim = 14 * art.fmt.w / 1080;
  if (!frG.mov && Math.hypot(p.x - frG.p0.x, p.y - frG.p0.y) < lim) return; frG.mov = true;
  if (!art.fmask){ art.fmask = document.createElement("canvas"); art.fmask.width = art.img.width; art.fmask.height = art.img.height; }
  const t = artXf(), m = art.fmask.getContext("2d"), a = frG.last; m.strokeStyle = "#fff"; m.lineCap = m.lineJoin = "round"; m.lineWidth = art.brush / t.sc; m.shadowColor = "#fff"; m.shadowBlur = Math.min(8, art.brush / t.sc * .2);
  m.beginPath(); m.moveTo((a.x - t.x) / t.sc, (a.y - t.y) / t.sc); m.lineTo((p.x - t.x) / t.sc, (p.y - t.y) / t.sc); m.stroke(); frG.last = p; drawArt();
}
function frUp(id){
  if (!frG || frG.id !== id) return; const g = frG; frG = null; if (g.mov) return syncFront();
  const t = artXf(), x = (g.p0.x - t.x) / t.sc, y = (g.p0.y - t.y) / t.sc;
  const e = (art.els || []).filter(q => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h).sort((a, b) => a.w * a.h - b.w * b.h)[0];
  if (e){ e.on = !e.on; drawArt(); syncFront(); } else toast("Aqui não achei texto. Arraste o dedo para pintar o que fica na frente.", 2800);
}
function setPick(on){ art.pick = on; frG = null; syncFront(); if (!on) renderLayers(); drawArt(); }
function syncFront(){
  if (art.pick && !frOn()) art.pick = false;
  const n = (art.els || []).filter(e => e.on).length, tot = (art.els || []).length, b = $("#frAuto");
  b.setAttribute("aria-pressed", !!art.auto); $("#frRow").hidden = !frOn() || !!art.detP; $("#frBox").hidden = !art.pick; $("#frLimpa").hidden = !art.fmask;
  $("#frPick").textContent = art.pick ? "Pronto" : "Escolher o que fica na frente"; $("#frPick").classList.toggle("primary", art.pick);
  $("#frMsg").textContent = !art.auto ? "Desligado: a igreja passa por cima de tudo." : !art.img ? "Quando você escolher a arte, a IA acha os textos sozinha." : !frOn() ? "Coloque a foto da igreja para usar." :
    art.detP ? "Identificando os textos da arte…" : art.detErr === "net" ? "Na primeira vez precisa de internet para baixar a IA. Tento de novo quando o sinal voltar." : art.detErr ? "Este celular não conseguiu identificar sozinho. Toque no botão e pinte o que fica na frente." :
    tot ? n + " de " + tot + " textos na frente da igreja." : "Não achei texto nesta arte. Toque no botão e pinte o que fica na frente.";
  if (art.pick) $("#artHint").textContent = "Toque num texto para ligar ou desligar. Arraste para pintar.";
}
$("#frAuto").addEventListener("click", () => { art.auto = !art.auto; LS.set("frAuto", art.auto); if (!art.auto) art.pick = false; syncFront(); renderLayers(); drawArt(); });
$("#frPick").addEventListener("click", () => setPick(!art.pick));
$("#frLimpa").addEventListener("click", () => { art.fmask = null; syncFront(); drawArt(); });
bindRange("frBrush", v => v, v => { art.brush = v; });
$$("#aSeg button").forEach(b => b.addEventListener("click", () => { if (art.pick && b.dataset.apane !== "a-igreja") setPick(false); syncFront(); }));

/* ---------- Arte: editar de novo com tudo solto ----------
   Junto da imagem pronta vai a arte original ("_base.jpg"); depois do fim do JPEG ficam os ajustes. */
const basePath = p => String(p).replace(/\.jpg$/, "_base.jpg"), MARCA = "\nDURAES-ARTE:";
function artEd(){ return !!done.editing && done.editKind === "art"; }
const ART_NUM = { zoom: [1, 4], ox: [-1, 1], oy: [-1, 1], chOp: [0, 100], chH: [15, 80], by: [-40, 100], txt: [20, 160], addrTxt: [14, 110], y: [-10, 92], xOff: [-.45, .45], ax: [-.6, .6], ay: [-90, 90], shade: [0, 100] };
async function sendBase(path, base){
  const r = await SB.storage.from(PB).upload(basePath(path), base, { contentType: "image/jpeg" });
  if (r.error && !temJa(r.error)){ if (isNet(r.error)) throw r.error; console.warn("arte original", r.error); }
}
async function artBase(){
  if (art.flat || !art.img) return null;
  const j = { v: 1, fmt: art.fmt.id, church: art.church, cf: art.cf, lg: art.lg, logoId: art.logoId, upper: art.upper, noHours: art.noHours, auto: art.auto, day: art.day,
    hours: $("#artHours").value, addr: $("#artAddr").value, foff: art.els ? art.els.map((e, i) => e.on ? -1 : i).filter(i => i >= 0) : [] };
  Object.keys(ART_NUM).forEach(k => { j[k] = art[k]; });
  const mini = (im, lado, tipo, q) => { const w = im.naturalWidth || im.width, h = im.naturalHeight || im.height, k = Math.min(1, lado / Math.max(w, h)), c = document.createElement("canvas"); c.width = Math.round(w * k); c.height = Math.round(h * k); c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); return c.toDataURL(tipo, q); };
  if (art.fmask) j.mask = mini(art.fmask, 900, "image/png"); if (art.bgToday && art.bg) j.bg = mini(art.bg, 1200, "image/jpeg", .82);
  return new Blob([await canvasBlob(art.img), MARCA + JSON.stringify(j)], { type: "image/jpeg" });
}
async function lerBase(blob){
  const u = new Uint8Array(await blobBytes(blob)), m = new TextEncoder().encode(MARCA);
  busca: for (let i = u.length - m.length; i >= 0; i--){ for (let k = 0; k < m.length; k++) if (u[i + k] !== m[k]) continue busca; return JSON.parse(new TextDecoder().decode(u.subarray(i + m.length))); }
  return null;
}
function artLigarTudo(){ renderArtFmts(); renderArtChips(); renderArtLogoChips(); syncArtLogo(); $("#artNoH").checked = !!art.noHours; syncFront(); updateAddBtn(); drawArt(); }
async function editArt(it){
  toast("Abrindo a arte para editar…");
  try{
    let blob = null, j = null;
    const b = await SB.storage.from(PB).download(basePath(it.path));
    if (!b.error){ blob = b.data; try{ j = await lerBase(blob); }catch(e){ j = null; } } else if (isNet(b.error)) throw b.error;
    if (!j) blob = await getBlob(it);
    const img = await decodeBlob(blob), c = document.createElement("canvas"); c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height; c.getContext("2d").drawImage(img, 0, 0);
    const pega = async d => /^data:image\/(png|jpeg);base64,/.test(d || "") ? loadImage(d).catch(() => null) : null, mk = j && await pega(j.mask), bg = j && await pega(j.bg);
    goView("arte");
    done.editing = it.id; done.editKind = "art"; art._bg = { bg: art.bg, bgToday: art.bgToday, bgSrc: art.bgSrc };
    art.img = c; art.undo = []; art.els = null; art.foff = []; art.fmask = null; art.pick = false; resetMask(); art.zoom = 1; art.ox = 0; art.oy = 0; art.flat = !j;
    if (j){
      Object.keys(ART_NUM).forEach(k => { const v = +j[k]; if (isFinite(v)) art[k] = clamp(v, ART_NUM[k][0], ART_NUM[k][1]); });
      art.fmt = ART_FMTS.find(f => f.id === j.fmt) || art.fmt; art.church = ["misturar", "suave", "nao"].includes(j.church) ? j.church : art.church;
      const n = (o, k, d, a, b2) => { const v = +(o || {})[k]; return isFinite(v) ? clamp(v, a, b2) : d; };
      art.cf = { z: n(j.cf, "z", 1, .3, 4), x: n(j.cf, "x", 0, -1, 1), y: n(j.cf, "y", 0, -1, 1) }; art.lg = { s: n(j.lg, "s", 11, 3, 80), x: n(j.lg, "x", .5, 0, 1), y: n(j.lg, "y", 2, -5, 95) };
      art.logoId = st.logos.find(l => l.id === j.logoId) ? j.logoId : null; art.upper = !!j.upper; art.noHours = !!j.noHours; art.auto = j.auto !== false; art.foff = (Array.isArray(j.foff) ? j.foff : []).filter(Number.isInteger);
      if (+j.day >= 0 && +j.day < 7) art.day = +j.day; art.extra = null; renderDays();
      [["#artHours", j.hours], ["#artAddr", j.addr]].forEach(([q, v]) => { $(q).value = String(v || "").slice(0, 300); $(q).dataset.touched = 1; });
      if (mk){ art.fmask = document.createElement("canvas"); art.fmask.width = c.width; art.fmask.height = c.height; art.fmask.getContext("2d").drawImage(mk, 0, 0, c.width, c.height); }
      if (bg){ art.bg = bg; art.bgToday = true; }
    } else { const r = c.width / c.height; art.fmt = ART_FMTS.reduce((a, f) => Math.abs(f.w / f.h - r) < Math.abs(a.w / a.h - r) ? f : a); }
    $("#aSeg button").click(); artLigarTudo(); sessSaveArt();
    toast(j ? "Arte aberta. Mude o que quiser e toque em Atualizar." : "Esta foi feita na versão antiga: a igreja e o endereço já estão colados nela. Para mudar, escolha a arte original de novo.", j ? 3200 : 6000);
  }catch(e){ toast("Não deu para abrir esta arte" + errHint(e), 3800); }
}
/* terminou de editar: volta o padrão de sempre para a próxima arte */
function endArtEdit(){
  done.editing = null; done.editKind = null;
  const p = LS.get("artPref", {});
  Object.assign(art, { fmt: ART_FMTS.find(f => f.id === p.fmt) || ART_FMTS[0], church: p.church || "misturar", chOp: p.chOp ?? 35, chH: p.chH ?? 42, cf: Object.assign({ z: 1, x: 0, y: 0 }, p.cf || {}), logoId: p.logoId || null, lg: Object.assign({ s: 11, x: .5, y: 2 }, p.lg || {}),
    upper: p.upper ?? true, txt: p.txt ?? TX_DEF.txt, addrTxt: p.addrTxt ?? TX_DEF.addrTxt, y: p.y ?? TX_DEF.y, xOff: p.xOff ?? 0, by: p.by ?? 0, ax: p.ax ?? 0, ay: p.ay ?? 0, shade: p.shade ?? 45, noHours: false, auto: LS.get("frAuto", true),
    img: null, els: null, fmask: null, foff: [], flat: false, pick: false, undo: [], zoom: 1, ox: 0, oy: 0 });
  if (art._bg){ Object.assign(art, art._bg); art._bg = null; } resetMask();
  ["#artHours", "#artAddr"].forEach(q => delete $(q).dataset.touched);
  applyDay(new Date().getDay(), true); artLigarTudo(); sessSaveArt(); applyCfg();
}

/* ---------- Internet: guarda o que já foi carregado e segura o que não subiu ---------- */
const net = { off: false };
const DADOS = "duraes-dados-1";
function authKey(){ try{ return Object.keys(localStorage).find(k => /^sb-.*-auth-token$/.test(k)); }catch(e){ return null; } }
function savedSession(){ try{ const s = JSON.parse(localStorage.getItem(authKey())); return s && s.user && s.refresh_token ? s : null; }catch(e){ return null; } }
function setOff(on){
  if (net.off === on) return; net.off = on; $("#netBar").hidden = !on;
  if (!on && SB){ SB.auth.refreshSession().catch(() => {}).then(() => { if (entered) entered = false; recheck(); flushFila(); syncFotos(); }); }
}
const cacheable = (u, m) => (m === "GET" && /\/rest\/v1\//.test(u)) || (m === "POST" && /\/rpc\/(is_approved|fluxo_equipe)$/.test(u));
async function netFetch(input, init = {}){
  const url = typeof input === "string" ? input : input.url, m = (init.method || "GET").toUpperCase(), s = savedSession();
  const single = /pgrst\.object/.test((init.headers && (init.headers.get ? init.headers.get("Accept") : init.headers.Accept)) || "") ? "&_1" : "";
  const ck = s && cacheable(url, m) && window.caches ? url + (url.includes("?") ? "&" : "?") + "_u=" + s.user.id + single : null;
  let old = null; if (ck){ try{ old = await (await caches.open(DADOS)).match(ck); }catch(e){} }
  const upload = /\/storage\/v1\/object/.test(url) && m !== "GET", ac = new AbortController();
  const tm = setTimeout(() => ac.abort(), old ? (net.off ? 4000 : 9000) : upload ? 120000 : 30000);
  if (init.signal) init.signal.addEventListener("abort", () => ac.abort());
  try{
    const r = await fetch(input, Object.assign({}, init, { signal: ac.signal }));
    if (r.status >= 500 && old) return old;
    if (ck && r.ok){ try{ const c = r.clone(); caches.open(DADOS).then(x => x.put(ck, c)).catch(() => {}); }catch(e){} }
    if (net.off && r.status < 500) setTimeout(() => setOff(false), 0);
    return r;
  }catch(e){
    if (!upload || navigator.onLine === false) setOff(true);
    if (old) return old;
    if (/grant_type=refresh_token/.test(url) && s) // sem internet: mantém a pessoa dentro com o que já está no celular; a sessão real renova quando voltar
      return new Response(JSON.stringify({ access_token: s.access_token, refresh_token: s.refresh_token, token_type: "bearer", expires_in: 300, user: s.user }), { status: 200, headers: { "Content-Type": "application/json" } });
    throw e.name === "AbortError" ? new TypeError("Failed to fetch") : e;
  }finally{ clearTimeout(tm); }
}
const isNet = e => /fetch|load failed|network|timeout/i.test(String((e && (e.message || e.name)) || "")) || navigator.onLine === false;
setInterval(() => { if (net.off && !document.hidden) checkNet(); }, 6000);
async function checkNet(){ try{ const r = await fetch("version.json?" + Date.now(), { cache: "no-store" }); if (r.ok) SB && SB.from("profiles").select("id").limit(1).then(() => {}); }catch(e){} }
window.addEventListener("online", () => { if (net.off) checkNet(); }); window.addEventListener("offline", () => setOff(true));
const newId = () => { if (crypto.randomUUID) return crypto.randomUUID(); const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128; const h = [...b].map(x => x.toString(16).padStart(2, "0")).join(""); return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20); };
const temJa = e => /exist|duplicate/i.test(String((e && e.message) || "")) || (e && e.code === "23505");
async function sendPronta(p, blob, base){
  const up = await SB.storage.from(PB).upload(p.path, blob, { contentType: "image/jpeg" }); if (up.error && !temJa(up.error)) throw up.error;
  if (base) await sendBase(p.path, base);
  const r = await SB.from("prontas").insert({ id: p.rid, path: p.path, kind: p.kind, ord: p.ord, author: p.author }); if (r.error && !temJa(r.error)){ if (!isNet(r.error)) SB.storage.from(PB).remove([p.path, basePath(p.path)]); throw r.error; }
}
const filaRows = async () => (await sessAll()).filter(r => /^__fila__/.test(r.id) && st.me && r.uid === st.me.id);
let filaBusy = false;
async function flushFila(){
  if (filaBusy || !st.me || net.off) return; filaBusy = true; let n = 0;
  try{
    for (const r of await filaRows()){
      try{ await sendPronta(r, r.blob, r.base ? new Blob([r.base], { type: "image/jpeg" }) : null); await sessDel(r.id); n++; if (r.link) { fluxo.link = r.link; await linkPronta(r.rid); } }
      catch(e){ if (isNet(e)) break; console.warn("fila", e); toast("Uma montagem guardada não subiu" + errHint(e), 4000); }
    }
  }finally{ filaBusy = false; }
  if (n){ toast(n + (n === 1 ? " montagem enviada" : " montagens enviadas") + " agora que a internet voltou", 3400); loadDone(); }
}
async function clearLocal(){
  try{ await sessDo("readwrite", s => s.clear()); }catch(e){}
  try{ if (window.caches){ await caches.delete(DADOS); await caches.delete("duraes-img-1"); } }catch(e){}
  try{ ["sessao", "snaps", "logoPos", "logoPosTop", "logoSeen", "lastLogo", "aba", "artPref"].forEach(k => localStorage.removeItem(k)); }catch(e){}
}

/* ---------- Supabase e login ---------- */
const CFG = window.DURAES_CONFIG || {};
const BUCKET = "midia";
let SB = null, recovering = false, entered = false, hiddenAt = 0;
st.isAdmin = false;
function pub(path){ return SB ? SB.storage.from(BUCKET).getPublicUrl(path).data.publicUrl : ""; }
function errHint(e){
  const m = String((e && (e.message || e.error_description)) || "");
  if (/row-level security|permission|not authorized|unauthorized|403/i.test(m)) return ". Só o administrador pode fazer isso.";
  if (/exceeded|too large|413/i.test(m)) return ". Arquivo grande demais.";
  if (/failed to fetch|networkerror|load failed|network connection/i.test(m)) return ". Verifique a internet.";
  return m ? " (" + m + ")" : "";
}
async function loadLogos(){
  const r = await SB.from("logos").select("*").order("created_at");
  if (!r.error && (r.data.length || !st.logos.length)) setLogos(r.data);
}
async function loadLayouts(){
  const r = await SB.from("layouts").select("id,name,faixas,created_at").order("created_at");
  if (!r.error) setLayouts(r.data.map(l => ({ id: l.id, name: l.name, rows: Array.isArray(l.faixas) && l.faixas.length ? l.faixas : [{ h: 1, cols: 1 }], createdAt: Date.parse(l.created_at) || 0 })));
}
async function loadCfg(){
  const r = await SB.from("config").select("*").eq("igreja_id", st.igreja.id).maybeSingle();
  if (r.data){
    st.cfg.address = r.data.address || ""; st.cfg.hours = r.data.hours || "";
    st.cfg.bgAssetId = r.data.bg_path || null; st.cfg.defaultLogoId = r.data.default_logo_id || null;
  }
  applyCfg(); renderLogoLib();
  if (!st._logoTouched && !st.logos.find(l => l.id === LS.get("lastLogo", null)) && st.cfg.defaultLogoId && st.logos.find(l => l.id === st.cfg.defaultLogoId)){ st.logoId = st.cfg.defaultLogoId; applyLogoPos(); renderLogoChips(); draw(); }
}
async function loadAll(){ setTimeout(syncFotos, 600); await loadLogos(); await Promise.all([loadLayouts(), loadCfg(), loadPresets(), loadSaved(), loadDone()]); if (st.isAdmin) loadTeam(false); if (fluxo.on) loadFluxo(true); }

let mode = "in";
function amsg(t, err){ const m = $("#aMsg"); m.textContent = t || ""; m.classList.toggle("err", !!err); }
function showAuth(which){ $("#auth").hidden = false; ["authForm", "authRecover", "authPending", "authStart", "authPay"].forEach(id => { $("#" + id).hidden = id !== which; }); }
function setMode(m){
  mode = m;
  $$("#authForm .tabs button").forEach(b => b.setAttribute("aria-selected", b.dataset.m === m));
  $("#fName").hidden = m !== "up";
  $("#aGo").textContent = m === "up" ? "Criar conta" : "Entrar";
  $("#aPass").autocomplete = m === "up" ? "new-password" : "current-password";
  amsg("");
}
$$("#authForm .tabs button").forEach(b => b.addEventListener("click", () => setMode(b.dataset.m)));
function ptErr(e){
  const m = String((e && e.message) || "");
  if (/invalid login/i.test(m)) return "E-mail ou senha incorretos.";
  if (/not confirmed/i.test(m)) return "Confirme seu e-mail antes de entrar. Veja a caixa de entrada e o spam.";
  if (/already registered|already exists/i.test(m)) return "Esse e-mail já tem conta. Use Entrar.";
  if (/at least 6|password should/i.test(m)) return "A senha precisa ter pelo menos 6 caracteres.";
  if (/valid email|invalid format/i.test(m)) return "Digite um e-mail válido.";
  if (/rate limit|too many/i.test(m)) return "Muitas tentativas. Espere alguns minutos.";
  if (/provider is not enabled|unsupported provider/i.test(m)) return "O login com Google ainda não foi ativado no Supabase.";
  if (/fetch|load failed|network/i.test(m)) return "Sem conexão com a internet.";
  return "Não deu certo: " + m;
}
const backUrl = () => location.origin + location.pathname;
$("#aGo").addEventListener("click", async () => {
  const email = $("#aEmail").value.trim(), password = $("#aPass").value, btn = $("#aGo");
  if (!email || !password) return amsg("Preencha e-mail e senha.", true);
  btn.disabled = true;
  try{
    if (mode === "up"){
      const name = $("#aName").value.trim();
      if (!name) return amsg("Digite seu nome.", true);
      const r = await SB.auth.signUp({ email, password, options: { data: { name }, emailRedirectTo: backUrl() } });
      if (r.error) throw r.error;
      if (!r.data.session){ setMode("in"); $("#aEmail").value = email; amsg("Conta criada! Enviamos um link para " + email + ". Confirme o e-mail e depois entre aqui."); }
    } else {
      const r = await SB.auth.signInWithPassword({ email, password });
      if (r.error) throw r.error;
    }
  }catch(e){ amsg(ptErr(e), true); }
  finally{ btn.disabled = false; }
});
["#aPass", "#aEmail", "#aName"].forEach(id => $(id).addEventListener("keydown", e => { if (e.key === "Enter") $("#aGo").click(); }));
$("#aGoogle").addEventListener("click", async () => {
  const r = await SB.auth.signInWithOAuth({ provider: "google", options: { redirectTo: backUrl() } });
  if (r.error) amsg(ptErr(r.error), true);
});
$("#aForgot").addEventListener("click", async () => {
  const email = $("#aEmail").value.trim();
  if (!email) return amsg("Digite seu e-mail acima e toque de novo em Esqueci minha senha.", true);
  const r = await SB.auth.resetPasswordForEmail(email, { redirectTo: backUrl() });
  amsg(r.error ? ptErr(r.error) : "Pronto! Enviamos um link para " + email + " para criar uma senha nova.", !!r.error);
});
$("#aSetPass").addEventListener("click", async () => {
  const p = $("#aNewPass").value;
  if (p.length < 6) return amsg("A senha precisa ter pelo menos 6 caracteres.", true);
  const r = await SB.auth.updateUser({ password: p });
  if (r.error) return amsg(ptErr(r.error), true);
  recovering = false; amsg(""); toast("Senha alterada");
  enter((await SB.auth.getSession()).data.session);
});
async function signOut(){
  if ((await filaRows()).length && !signOut.ok){ signOut.ok = true; return toast("Há montagem que ainda não subiu. Toque em Sair de novo para sair mesmo assim.", 4500); }
  try{ await SB.auth.signOut(net.off ? { scope: "local" } : undefined); }catch(e){}
  try{ const k = authKey(); if (k) localStorage.removeItem(k); }catch(e){}
  sessRestoring = true; clearTimeout(sessTimer); // não regrava nada na saída
  await clearLocal(); location.reload();
}
$("#pendOut").addEventListener("click", signOut);
$("#signOut").addEventListener("click", signOut);
$("#pendCheck").addEventListener("click", async () => enter((await SB.auth.getSession()).data.session));
$("#hello").addEventListener("click", () => $('nav.top [data-view="lib"]').click());
$("#hello").style.cursor = "pointer";

let enterQ = Promise.resolve(), retryT = 0;
function enter(session){ enterQ = enterQ.then(() => enterNow(session)).catch(e => semRede(e)); return enterQ; }
function semRede(e){
  console.warn("entrar:", e);
  if (!st.me){ showAuth("authForm"); amsg("Sem conexão com o servidor. Tentando de novo…", true); }
  clearTimeout(retryT); retryT = setTimeout(recheck, 5000);
}
async function recheck(){
  if (recovering || !SB) return;
  const { data, error } = await SB.auth.getSession().catch(error => ({ data: {}, error }));
  if (error) return semRede(error);
  if (!data.session && st.me) return semRede(new Error("sessão"));
  return enter(data.session);
}
async function enterNow(session){
  if (recovering) return;
  if (!session){ entered = false; showAuth("authForm"); if ($("#aMsg").textContent === "Entrando…") amsg(""); return; }
  const u = session.user, meta = u.user_metadata || {};
  const r = await SB.from("profiles").select("*").eq("id", u.id).maybeSingle();
  if (r.error) throw r.error;
  const p = r.data;
  const name = (p && p.name) || meta.name || meta.full_name || (u.email || "").split("@")[0];
  const first = String(name).trim().split(/\s+/)[0] || "você";
  if (p && pendConvite()){
    const code = pendConvite(); setPend("convitePend", "");
    const j = await SB.rpc("entrar_convite", { p_codigo: code });
    if (j.error){ amsg(rpcErr(j.error), true); }
    else { toast("Você entrou na equipe " + j.data, 3600); return enterNow(session); }
  }
  if (!p || !p.igreja_id){ showStart(first, p); return; }
  const igR = await SB.from("igrejas").select("*").eq("id", p.igreja_id).maybeSingle(); if (igR.error) throw igR.error;
  const apR = await SB.rpc("is_approved"); if (apR.error) throw apR.error;
  const ig = igR.data, ok = apR.data === true;
  if (!ok){
    if (ig && ig.dono === u.id){ showPay(ig, first); return; }
    showAuth("authPending");
    $("#pendMsg").textContent = !p.approved
      ? "Olá, " + first + "! Sua conta foi criada. Peça para o administrador liberar seu acesso. Depois toque em Verificar de novo."
      : "Olá, " + first + "! A assinatura da " + ((ig && ig.nome) || "sua igreja") + " está pendente. Avise o responsável pela conta. Depois toque em Verificar de novo.";
    return;
  }
  if (LS.get("dono", u.id) !== u.id){ await clearLocal(); st.photos = []; st.slots.forEach(x => { x.photoId = null; }); art.img = null; art.bg = null; art.bgSrc = null; renderTray(); draw(); drawArt(); }
  st.igreja = ig; st.plataforma = !!p.plataforma; $("#painelTab").hidden = $("#liPainel").hidden = !st.plataforma; $("#helloIni").textContent = first.charAt(0).toUpperCase();
  st.isAdmin = !!p.is_admin; st.me = { id: u.id, name, email: u.email };
  const h = new Date().getHours();
  $("#helloHi").textContent = (h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite") + ",";
  $("#helloName").textContent = first;
  const av = meta.avatar_url || meta.picture;
  if (av){ $("#helloAv").src = av; $("#helloAv").hidden = false; } else $("#helloAv").hidden = true;
  $("#hello").hidden = false;
  $("#acctName").textContent = name;
  $("#acctEmail").textContent = (u.email || "") + (st.isAdmin ? " (administrador)" : "") + (ig ? " · " + ig.nome : "");
  applyRole();
  setFluxoAccess(!!(p.is_admin || p.fluxo));
  $("#auth").hidden = true; amsg("");
  LS.set("dono", u.id);
  if (!entered){ entered = true; await loadAll(); flushFila(); }
}
function applyRole(){
  const a = st.isAdmin;
  ["#logoIn", "#bgIn"].forEach(sel => { $(sel).parentElement.hidden = !a; });
  $("#logoName").hidden = !a;
  $("#teamPanel").hidden = $("#liTeam").hidden = !a;
  renderIgreja();
  let n = $("#roleNote");
  if (!a && !n){
    n = document.createElement("p"); n.id = "roleNote"; n.className = "muted";
    n.textContent = "Quem sobe logos e a foto da igreja é o administrador. Tudo que ele sobe aparece para você automaticamente.";
    $("#logoList").before(n);
  }
  if (n) n.hidden = a;
  renderLogoLib(); renderSaved(); renderPresets();
}
async function loadTeam(notify = true){
  if (!st.igreja) return;
  const r = await SB.from("profiles").select("*").eq("igreja_id", st.igreja.id).order("created_at");
  const box = $("#teamList"); box.innerHTML = "";
  if (r.error) return;
  r.data.forEach(p => {
    const it = document.createElement("div"); it.className = "teamitem";
    it.innerHTML = '<div class="who"><b></b><small></small></div><span class="pill"></span><button class="btn small" data-a="ap"></button><button class="btn small" data-a="ad"></button><button class="btn small" data-a="fx"></button><button class="btn small" data-a="rm">Remover</button>';
    it.querySelector("b").textContent = p.name || "(sem nome)";
    it.querySelector("small").textContent = p.email || "";
    const pill = it.querySelector(".pill");
    pill.textContent = p.is_admin ? "Admin" : p.approved ? "Liberado" : "Aguardando";
    pill.classList.toggle("ok", !!p.approved);
    const ap = it.querySelector('[data-a="ap"]'), ad = it.querySelector('[data-a="ad"]');
    ap.textContent = p.approved ? "Bloquear" : "Liberar"; if (!p.approved) ap.classList.add("primary");
    ad.textContent = p.is_admin ? "Tirar admin" : "Tornar admin"; ad.hidden = !p.approved;
    const rm = it.querySelector('[data-a="rm"]'), fx = it.querySelector('[data-a="fx"]');
    fx.textContent = p.fluxo ? "Fluxo: liberado" : "Liberar Fluxo"; fx.hidden = !p.approved || p.is_admin;
    if (p.fluxo) fx.classList.add("soft");
    fx.addEventListener("click", async () => {
      const x = await SB.from("profiles").update({ fluxo: !p.fluxo }).eq("id", p.id);
      if (x.error) toast("Não deu" + errHint(x.error)); else toast(p.fluxo ? "Fluxo bloqueado para " + (p.name || "") : "Fluxo liberado para " + (p.name || ""));
      loadTeam(false);
    });
    if (st.me && p.id === st.me.id){ ap.hidden = true; ad.hidden = true; rm.hidden = true; }
    if (st.igreja && p.id === st.igreja.dono){ ap.hidden = true; ad.hidden = true; rm.hidden = true; pill.textContent = "Responsável"; }
    armButton(rm, "Remover", async () => {
      const x = await SB.rpc("admin_delete_user", { uid: p.id });
      if (x.error) toast("Não deu para remover" + errHint(x.error), 3800); else toast((p.name || "Pessoa") + " saiu da equipe");
      loadTeam(false);
    });
    ap.addEventListener("click", async () => {
      const x = await SB.from("profiles").update({ approved: !p.approved, is_admin: p.approved ? false : p.is_admin }).eq("id", p.id);
      if (x.error) toast("Não deu" + errHint(x.error)); else toast(p.approved ? "Acesso bloqueado" : "Acesso liberado");
      loadTeam(false);
    });
    ad.addEventListener("click", async () => {
      const x = await SB.from("profiles").update({ is_admin: !p.is_admin }).eq("id", p.id);
      if (x.error) toast("Não deu" + errHint(x.error));
      loadTeam(false);
    });
    box.appendChild(it);
  });
  if (st.igreja){ const n = r.data.filter(p => p.approved).length; $("#igInfo").dataset.n = n; renderIgreja(); }
  const waiting = r.data.filter(p => !p.approved).length;
  if (waiting && notify !== false) toast(waiting + " pessoa(s) esperando liberação na Biblioteca", 3600);
  if (waiting && !loadTeam._told){ loadTeam._told = true; toast(waiting + " pessoa(s) esperando liberação na Biblioteca", 3600); }
}

/* ---------- Painel do dono da plataforma ---------- */
const pn = { dias: 30, filtro: "todas", igs: [], ev: [] };
const PRECO_NUM = { individual: 12.9, equipe: 29.9, cortesia: 0 };
const brl = v => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const STATUS_TXT = { pendente: ["Aguardando pagamento", "warn"], ativa: ["Em dia", "ok"], atrasada: ["Atrasada", "bad"], cancelada: ["Cancelada", "bad"], bloqueada: ["Bloqueada", "bad"] };
async function loadPainel(){
  if (!st.plataforma) return;
  const desde = new Date(Date.now() - 90 * 864e5).toISOString();
  const [a, b] = await Promise.all([SB.rpc("painel_igrejas"), SB.from("eventos").select("tipo,origem,campanha,sessao,criado_em").gte("criado_em", desde).order("criado_em", { ascending: false }).limit(20000)]);
  if (a.error) return toast("Não deu para carregar o painel" + errHint(a.error), 3800);
  pn.igs = a.data || []; pn.ev = b.data || [];
  renderPainel();
}
function renderPainel(){
  const igs = pn.igs, hoje = Date.now(), mesIni = new Date(); mesIni.setDate(1); mesIni.setHours(0, 0, 0, 0);
  const pagantes = igs.filter(i => i.liberada && i.plano !== "cortesia" && i.status !== "pendente");
  const receita = pagantes.filter(i => i.status !== "cancelada").reduce((t, i) => t + PRECO_NUM[i.plano], 0);
  const novas = igs.filter(i => Date.parse(i.criada) >= mesIni && i.plano !== "cortesia" && i.pago_ate).length;
  const pend = igs.filter(i => i.status === "pendente").length;
  const risco = igs.filter(i => i.status === "atrasada" || (i.liberada && i.plano !== "cortesia" && (!i.ultima || hoje - Date.parse(i.ultima) > 14 * 864e5))).length;
  const pessoas = igs.reduce((t, i) => t + (i.membros || 0), 0);
  const k = [["Assinantes", pagantes.length, pagantes.filter(i => i.plano === "equipe").length + " Equipe · " + pagantes.filter(i => i.plano === "individual").length + " Individual"],
    ["Receita por mês", brl(receita), "assinaturas em dia"], ["Novas no mês", novas, "pagaram a 1ª vez"],
    ["Sem pagar", pend, "criaram a conta e pararam"], ["Precisam de atenção", risco, "atrasadas ou sem usar há 14 dias"], ["Pessoas usando", pessoas, igs.length + " contas no total"]];
  const kb = $("#pzKpis"); kb.innerHTML = "";
  k.forEach(([t, v, sub]) => { const d = document.createElement("div"); d.className = "kpi"; d.innerHTML = "<small></small><b></b><span></span>"; d.children[0].textContent = t; d.children[1].textContent = v; d.children[2].textContent = sub; kb.appendChild(d); });

  const rb = $("#pnRange"); rb.innerHTML = "";
  [[7, "7 dias"], [30, "30 dias"], [90, "90 dias"]].forEach(([d, l]) => { const c = document.createElement("button"); c.className = "chip"; c.textContent = l; c.setAttribute("aria-pressed", pn.dias === d); c.addEventListener("click", () => { pn.dias = d; renderPainel(); }); rb.appendChild(c); });
  const lim = hoje - pn.dias * 864e5, ev = pn.ev.filter(e => Date.parse(e.criado_em) >= lim);
  const uniq = t => new Set(ev.filter(e => e.tipo === t).map(e => e.sessao || e.criado_em)).size;
  const contas = igs.filter(i => Date.parse(i.criada) >= lim && i.plano !== "cortesia");
  const steps = [["Visitas", uniq("visita")], ["Clicaram em assinar", uniq("clique_assinar")], ["Preencheram os dados", uniq("checkout")], ["Criaram a conta", contas.length], ["Pagaram", contas.filter(i => i.pago_ate).length]];
  const mx = Math.max(1, ...steps.map(s => s[1])), fb = $("#pnFunil"); fb.innerHTML = "";
  steps.forEach(([t, v], idx) => {
    const d = document.createElement("div"); d.className = "fstep";
    const pct = idx && steps[idx - 1][1] ? " (" + Math.round(v / steps[idx - 1][1] * 100) + "%)" : "";
    d.innerHTML = '<span></span><div class="bar"><i></i></div><b></b>'; d.children[0].textContent = t; d.querySelector("i").style.width = (v / mx * 100) + "%"; d.children[2].textContent = v; d.title = t + ": " + v + pct;
    fb.appendChild(d);
  });
  const orig = {}; ev.filter(e => e.tipo === "visita").forEach(e => { const o = e.campanha ? (e.origem || "direto") + " / " + e.campanha : (e.origem || "direto"); orig[o] = (orig[o] || 0) + 1; });
  const top = Object.entries(orig).sort((a, b) => b[1] - a[1]).slice(0, 6);
  $("#pnOrig").textContent = top.length ? "De onde vieram: " + top.map(([o, n]) => o + " (" + n + ")").join(" · ") : "Ainda não há visitas registradas nesse período.";

  const fb2 = $("#pnFiltro"); fb2.innerHTML = "";
  [["todas", "Todas"], ["dia", "Em dia"], ["pend", "Sem pagar"], ["atencao", "Atenção"]].forEach(([f, l]) => { const c = document.createElement("button"); c.className = "chip"; c.textContent = l; c.setAttribute("aria-pressed", pn.filtro === f); c.addEventListener("click", () => { pn.filtro = f; renderPainel(); }); fb2.appendChild(c); });
  const lista = igs.filter(i => pn.filtro === "todas" || (pn.filtro === "dia" && i.liberada && i.status !== "pendente") || (pn.filtro === "pend" && i.status === "pendente")
    || (pn.filtro === "atencao" && (["atrasada", "cancelada", "bloqueada"].includes(i.status) || (i.liberada && i.plano !== "cortesia" && (!i.ultima || hoje - Date.parse(i.ultima) > 14 * 864e5)))));
  const lb = $("#pnLista"); lb.innerHTML = lista.length ? "" : '<p class="muted" style="margin-top:10px">Nenhuma igreja aqui.</p>';
  lista.forEach(i => {
    const d = document.createElement("div"); d.className = "igcard";
    d.innerHTML = '<div class="top"><b></b><span class="st acc pl"></span><span class="st stt"></span></div><div class="meta"></div><div class="row"></div>';
    d.querySelector("b").textContent = i.nome + (i.cidade ? " · " + i.cidade : "");
    d.querySelector(".pl").textContent = i.plano === "cortesia" ? "Cortesia" : i.plano === "equipe" ? "Equipe" : "Individual";
    const [stt, cls] = i.plano === "cortesia" && i.status === "ativa" ? ["Grátis", "ok"] : STATUS_TXT[i.status] || [i.status, ""];
    const sp = d.querySelector(".stt"); sp.textContent = stt; sp.classList.add(cls);
    const fmt = x => x ? new Date(x).toLocaleDateString("pt-BR") : "nunca";
    const meta = [(i.dono_nome || "") + (i.dono_email ? " · " + i.dono_email : ""), i.membros + (i.membros === 1 ? " pessoa" : " pessoas"), i.prontas_30d + " montagens em 30 dias", "última: " + fmt(i.ultima)];
    if (i.pago_ate && i.plano !== "cortesia") meta.push("pago até " + i.pago_ate.split("-").reverse().join("/"));
    meta.push("desde " + fmt(i.criada));
    meta.forEach(t => { const m = document.createElement("span"); m.textContent = t; d.querySelector(".meta").appendChild(m); });
    const row = d.querySelector(".row");
    if (i.whatsapp){ const a = document.createElement("a"); a.className = "btn small"; a.textContent = "WhatsApp"; a.target = "_blank"; a.rel = "noopener"; a.href = "https://wa.me/55" + i.whatsapp.replace(/\D/g, ""); row.appendChild(a); }
    const act = (label, acao, dias) => { const b = document.createElement("button"); b.className = "btn small"; b.textContent = label; armButton(b, label, async () => { const r = await SB.rpc("painel_acao", { g: i.id, acao, dias: dias || 0 }); if (r.error) toast("Não deu" + errHint(r.error)); else { toast("Feito"); loadPainel(); } }); row.appendChild(b); };
    if (i.plano !== "cortesia"){ act("+7 dias grátis", "dias", 7); act("Tornar cortesia", "cortesia"); }
    if (i.status === "bloqueada") act("Desbloquear", "desbloquear"); else if (st.igreja && i.id !== st.igreja.id) act("Bloquear", "bloquear");
    lb.appendChild(d);
  });
}

/* ---------- Igrejas: cadastro, convite, pagamento ---------- */
const PLANOS = { individual: { nome: "Individual", preco: "R$ 12,90/mês", lim: 1 }, equipe: { nome: "Equipe", preco: "R$ 29,90/mês", lim: 10 }, cortesia: { nome: "Cortesia", preco: "grátis", lim: null } };
function setPend(k, v){ try{ v ? localStorage.setItem(k, v) : localStorage.removeItem(k); }catch(e){} }
function getPend(k){ try{ return localStorage.getItem(k) || ""; }catch(e){ return ""; } }
const pendConvite = () => getPend("convitePend");
function codeFrom(t){ t = String(t || "").trim(); const m = t.match(/convite=([a-z0-9]+)/i); return (m ? m[1] : t.replace(/^.*\//, "")).toLowerCase(); }
(() => {
  const q = new URLSearchParams(location.search), c = q.get("convite"), pl = q.get("plano");
  if (c) setPend("convitePend", codeFrom(c));
  if (pl && PLANOS[pl] && pl !== "cortesia") setPend("planoPend", pl);
  if (c || pl){ q.delete("convite"); q.delete("plano"); const rest = q.toString(); history.replaceState(null, "", location.pathname + (rest ? "?" + rest : "") + location.hash); }
  if (c && $("#authForm")){ setTimeout(() => { if (!entered && !$("#auth").hidden && !$("#authForm").hidden){ setMode("up"); amsg("Você recebeu um convite. Crie a sua conta (ou entre, se já tiver) e você cai direto na equipe."); } }, 50); }
})();
function rpcErr(e){ const m = String((e && e.message) || ""); return /fetch|load failed|network/i.test(m) ? "Sem conexão com a internet." : m.replace(/^.*?:\s*/, "") || "Não deu certo."; }
let startPlano = getPend("planoPend") || "equipe";
function syncPick(box, attr, val){ $$("#" + box + " .pp").forEach(b => b.setAttribute("aria-pressed", b.dataset[attr] === val)); }
$$("#planPick .pp").forEach(b => b.addEventListener("click", () => { startPlano = b.dataset.plano; syncPick("planPick", "plano", startPlano); }));
function showStart(first, p, ig){
  showAuth("authStart"); amsg("");
  $("#startHi").textContent = "Olá, " + first + "! Falta pouco. Crie a conta da sua igreja ou entre na equipe de alguém pelo convite.";
  syncPick("planPick", "plano", startPlano);
  if (ig){ $("#sNome").value = ig.nome || ""; $("#sCidade").value = ig.cidade || ""; $("#sZap").value = ig.whatsapp || ""; }
}
$("#sZap").addEventListener("input", e => { const d = e.target.value.replace(/\D/g, "").slice(0, 11); e.target.value = d.length > 6 ? "(" + d.slice(0, 2) + ") " + d.slice(2, d.length - 4) + "-" + d.slice(-4) : d.length > 2 ? "(" + d.slice(0, 2) + ") " + d.slice(2) : d; });
$("#sGo").addEventListener("click", async () => {
  const nome = $("#sNome").value.trim(), btn = $("#sGo");
  if (nome.length < 3) return amsg("Digite o nome da igreja.", true);
  if ($("#sZap").value.replace(/\D/g, "").length < 10) return amsg("Digite o WhatsApp com DDD.", true);
  btn.disabled = true;
  const r = await SB.rpc("criar_igreja", { p_nome: nome, p_plano: startPlano, p_cidade: $("#sCidade").value.trim(), p_whatsapp: $("#sZap").value.trim() });
  btn.disabled = false;
  if (r.error) return amsg(rpcErr(r.error), true);
  setPend("planoPend", ""); amsg("");
  enter((await SB.auth.getSession()).data.session);
});
$("#sConvGo").addEventListener("click", async () => {
  const code = codeFrom($("#sConv").value); if (!code) return amsg("Cole o link do convite.", true);
  const r = await SB.rpc("entrar_convite", { p_codigo: code });
  if (r.error) return amsg(rpcErr(r.error), true);
  toast("Você entrou na equipe " + r.data, 3600); amsg("");
  enter((await SB.auth.getSession()).data.session);
});
$("#startOut").addEventListener("click", signOut);
$("#payOut").addEventListener("click", signOut);
let payIg = null, payForma = getPend("formaPend") || "PIX";
$$("#payPick .pp").forEach(b => b.addEventListener("click", () => { payForma = b.dataset.forma; setPend("formaPend", payForma); syncPick("payPick", "forma", payForma); }));
function showPay(ig, first){
  payIg = ig; showAuth("authPay"); amsg("");
  const pl = PLANOS[ig.plano] || PLANOS.individual;
  const blocked = ig.status === "bloqueada";
  $("#payMsg").textContent = blocked ? "A conta da " + ig.nome + " está bloqueada. Fale com o suporte."
    : ig.status === "pendente" ? "Olá, " + first + "! Falta só o pagamento para liberar a conta da " + ig.nome + "."
    : "Olá, " + first + "! A assinatura da " + ig.nome + " venceu. Pague para voltar a usar. Nada foi apagado.";
  $("#paySum").innerHTML = ""; const a = document.createElement("b"); a.textContent = "Plano " + pl.nome; const b = document.createElement("span"); b.textContent = pl.preco; $("#paySum").append(a, b);
  $("#payForm").hidden = blocked; $("#pPlan").hidden = ig.status !== "pendente";
  syncPick("payPick", "forma", payForma);
}
$("#pDoc").addEventListener("input", e => {
  const d = e.target.value.replace(/\D/g, "").slice(0, 14);
  e.target.value = d.length <= 11 ? d.replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2")
    : d.replace(/^(\d{2})(\d)/, "$1.$2").replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3").replace(/\.(\d{3})(\d)/, ".$1/$2").replace(/(\d{4})(\d)/, "$1-$2");
});
async function assinar(body){
  const r = await SB.functions.invoke("asaas-assinar", { body });
  let err = r.error ? (r.error.message || "erro") : r.data && r.data.erro;
  if (r.error && r.error.context && r.error.context.json){ try{ const j = await r.error.context.json(); if (j && j.erro) err = j.erro; }catch(e){} }
  return { err, data: r.data };
}
$("#pGo").addEventListener("click", async () => {
  const doc = $("#pDoc").value.replace(/\D/g, ""), btn = $("#pGo");
  if (doc.length !== 11 && doc.length !== 14) return amsg("Digite um CPF ou CNPJ válido.", true);
  btn.disabled = true; amsg("Gerando o pagamento…");
  const { err, data } = await assinar({ plano: payIg.plano, doc, forma: payForma });
  btn.disabled = false;
  if (err || !data || !data.url) return amsg(err ? "Não deu para gerar o pagamento: " + err : "Não deu para gerar o pagamento.", true);
  amsg("Abrindo o pagamento… Depois de pagar, volte aqui e toque em Já paguei.");
  let u = null; try{ u = new URL(data.url); }catch(e){}
  if (!u || u.protocol !== "https:" || !/(^|\.)asaas\.com$/.test(u.hostname)) return amsg("O link de pagamento veio diferente do esperado. Tente de novo.", true);
  location.href = u.href;
});
$("#pCheck").addEventListener("click", async () => {
  const btn = $("#pCheck"); btn.disabled = true; amsg("Verificando o pagamento…");
  const { err, data } = await assinar({ verificar: true });
  const session = (await SB.auth.getSession()).data.session;
  await enter(session);
  btn.disabled = false;
  if (!$("#authPay").hidden){
    amsg(err ? "Não deu para verificar: " + err : data && data.pago ? "Pagamento encontrado. Toque de novo." : "Ainda não encontrei o pagamento. Se você acabou de pagar, espere um minuto e toque de novo.", !!err || !(data && data.pago));
  }
});
$("#pPlan").addEventListener("click", async () => {
  startPlano = payIg.plano; const s = (await SB.auth.getSession()).data.session;
  showStart(((s && s.user.user_metadata.name) || "").split(" ")[0] || "você", null, payIg);
});

function conviteUrl(){ return location.origin + location.pathname + "?convite=" + (st.igreja && st.igreja.convite || ""); }
function renderIgreja(){
  const ig = st.igreja; if (!ig || !$("#igNome")) return;
  const pl = PLANOS[ig.plano] || PLANOS.individual, n = +$("#igInfo").dataset.n || 0;
  $("#igNome").textContent = ig.nome;
  $("#igPlano").textContent = "Plano " + pl.nome;
  const parts = [];
  if (n) parts.push(n + (pl.lim ? " de " + pl.lim : "") + (n === 1 ? " pessoa" : " pessoas"));
  if (ig.pago_ate && ig.plano !== "cortesia"){ const d = ig.pago_ate.split("-"); parts.push("pago até " + d[2] + "/" + d[1]); }
  $("#igInfo").textContent = parts.join(" · ");
  $("#convBox").hidden = ig.plano === "individual";
  $("#upBox").hidden = ig.plano !== "individual" || ig.dono !== (st.me && st.me.id);
  $("#convLink").textContent = conviteUrl();
  $("#igRen").value = ig.nome;
  const souDono = st.me && ig.dono === st.me.id;
  $("#cancelRow").hidden = !souDono || ig.plano === "cortesia" || !ig.asaas_assinatura;
  $("#subCancel").hidden = ig.status === "cancelada";
  $("#cancelInfo").textContent = ig.status === "cancelada" ? "Assinatura cancelada. Você usa até " + (ig.pago_ate ? ig.pago_ate.split("-").reverse().join("/") : "o fim do período pago") + "." : "";
  $("#teamLead").hidden = ig.plano === "individual";
  $("#teamList").hidden = ig.plano === "individual";
}
$("#convCopy").addEventListener("click", async () => {
  try{ await navigator.clipboard.writeText(conviteUrl()); toast("Link copiado. Mande no grupo da equipe."); }
  catch(e){ const r = document.createRange(); r.selectNodeContents($("#convLink")); const s = getSelection(); s.removeAllRanges(); s.addRange(r); toast("Selecionei o link. Copie e mande para a equipe."); }
});
$("#convShare").addEventListener("click", async () => {
  const text = "Entra na equipe da mídia da " + st.igreja.nome + " no Estúdio da Mídia: " + conviteUrl();
  if (navigator.share){ try{ await navigator.share({ text }); return; }catch(e){ if (e && e.name === "AbortError") return; } }
  window.open("https://wa.me/?text=" + encodeURIComponent(text), "_blank");
});
armButton($("#convNew"), "Gerar link novo", async () => {
  const r = await SB.rpc("novo_convite");
  if (r.error) return toast("Não deu" + errHint(r.error));
  st.igreja.convite = r.data; renderIgreja(); toast("Link novo gerado. O antigo parou de funcionar.", 3600);
});
$("#igRenGo").addEventListener("click", async () => {
  const nome = $("#igRen").value.trim(); if (!nome) return;
  const r = await SB.rpc("renomear_igreja", { p_nome: nome });
  if (r.error) return toast("Não deu" + errHint(r.error));
  st.igreja.nome = nome; renderIgreja(); toast("Nome atualizado");
});
armButton($("#subCancel"), "Cancelar assinatura", async () => {
  const { err } = await assinar({ cancelar: true });
  if (err) return toast("Não deu para cancelar: " + err, 4200);
  st.igreja.status = "cancelada"; renderIgreja(); toast("Assinatura cancelada. Nada mais será cobrado.", 4200);
});
$("#upEquipe").addEventListener("click", async () => {
  const btn = $("#upEquipe"); btn.disabled = true; toast("Mudando o plano…", 3000);
  const { err } = await assinar({ plano: "equipe", trocar: true });
  btn.disabled = false;
  if (err) return toast("Não deu para mudar o plano: " + err, 4200);
  st.igreja.plano = "equipe"; st.igreja.max_membros = 10; renderIgreja();
  toast("Pronto! Agora é plano Equipe. O novo valor vem na próxima cobrança.", 4200);
});

(async () => {
  if (!window.supabase || !CFG.url || !CFG.key || /COLE/i.test(CFG.url + CFG.key)){
    showAuth("authForm"); $("#authForm").hidden = true;
    amsg(!window.supabase ? "Não deu para carregar o sistema de login. Verifique a internet e abra de novo." : "O app ainda não está ligado ao Supabase. Abra o arquivo config.js e cole a URL e a chave do projeto.", true);
    return;
  }
  SB = window.supabase.createClient(CFG.url, CFG.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }, global: { fetch: netFetch } });
  try{ if (Object.keys(localStorage).some(k => /^sb-.*-auth-token$/.test(k))) amsg("Entrando…"); }catch(e){}
  SB.auth.onAuthStateChange((ev, session) => {
    if (ev === "PASSWORD_RECOVERY"){ recovering = true; showAuth("authRecover"); amsg("Digite sua nova senha."); return; }
    if (ev === "SIGNED_OUT"){ entered = false; st.me = null; clearTimeout(retryT); showAuth("authForm"); return; }
    if (entered && session && st.me && st.me.id === session.user.id) return;
    if (ev === "SIGNED_IN" || ev === "INITIAL_SESSION" || ev === "TOKEN_REFRESHED") setTimeout(() => enter(session), 0);
  });
  document.addEventListener("visibilitychange", async () => {
    // voltar da galeria ou da câmera não recarrega tudo: só depois de 1 minuto fora
    if (document.visibilityState !== "visible"){ hiddenAt = Date.now(); return; }
    if (!entered || recovering || Date.now() - hiddenAt < 60000) return;
    entered = false; recheck();
  });
})();
/* versão nova: atualiza sozinho ao abrir; com o app aberto, avisa */
const APP_VER = "2026-12-25c";
async function checkVer(abrindo){
  try{
    const v = (await (await fetch("version.json?" + Date.now(), { cache: "no-store" })).json()).v;
    if (!v || v === APP_VER) return;
    let ja = null; try{ ja = sessionStorage.getItem("verTry"); }catch(e){ return; }
    if (abrindo && ja !== v && !/access_token|code=/.test(location.href)){ sessionStorage.setItem("verTry", v); location.reload(); return; }
    $("#verBar").hidden = false;
  }catch(e){}
}
$("#verBar").addEventListener("click", () => { flushSession(); setTimeout(() => location.reload(), 300); });
checkVer(true);
if (window.top !== window.self) document.documentElement.style.display = "none"; // não abre dentro de outro site
{ const a = LS.get("aba", null); if (a && Date.now() - a.t < 20 * 60e3 && ["mont", "arte", "poster"].includes(a.v)) goView(a.v); else viewChanged("home"); }
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkVer(false); });
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
})();
