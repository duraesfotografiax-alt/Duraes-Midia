/* Acha os textos de uma arte pronta e recorta só as letras (roda no próprio aparelho).
   Detector: PP-OCRv4 (Apache 2.0) com onnxruntime-web (MIT). */
const base = new URL("./", import.meta.url).href;
let sess = null;
async function carregar(){
  if (!sess) sess = (async () => {
    const ort = await import(base + "ort.wasm.min.mjs");
    ort.env.wasm.wasmPaths = base; ort.env.wasm.numThreads = 1;
    const r = await fetch(base + "texto.onnx"); if (!r.ok) throw new Error("Failed to fetch");
    return { ort, s: await ort.InferenceSession.create(new Uint8Array(await r.arrayBuffer()), { executionProviders: ["wasm"], graphOptimizationLevel: "all" }) };
  })().catch(e => { sess = null; throw e; });
  return sess;
}
const cv = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

/* caixas de texto numa escala */
async function caixas(img, lado){
  const { ort, s } = await carregar(), k = lado / Math.max(img.width, img.height);
  const w = Math.max(32, Math.round(img.width * k / 32) * 32), h = Math.max(32, Math.round(img.height * k / 32) * 32), c = cv(w, h), x = c.getContext("2d", { willReadFrequently: true });
  x.imageSmoothingQuality = "high"; x.drawImage(img, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, n = w * h, t = new Float32Array(n * 3);
  for (let i = 0; i < n; i++){ t[i] = (d[i * 4 + 2] / 255 - .485) / .229; t[n + i] = (d[i * 4 + 1] / 255 - .456) / .224; t[2 * n + i] = (d[i * 4] / 255 - .406) / .225; }
  c.width = 0;
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", t, [1, 3, h, w]) }), p = out[s.outputNames[0]].data;
  const seen = new Uint8Array(n), q = new Int32Array(n), res = [], sx = img.width / w, sy = img.height / h;
  for (let i = 0; i < n; i++){
    if (seen[i] || p[i] < .3) continue;
    let a = 0, b = 0, sum = 0, x0 = w, y0 = h, x1 = 0, y1 = 0; q[b++] = i; seen[i] = 1;
    while (a < b){
      const j = q[a++], X = j % w, Y = (j / w) | 0; sum += p[j];
      if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
      if (X > 0 && !seen[j - 1] && p[j - 1] >= .3){ seen[j - 1] = 1; q[b++] = j - 1; } if (X < w - 1 && !seen[j + 1] && p[j + 1] >= .3){ seen[j + 1] = 1; q[b++] = j + 1; }
      if (Y > 0 && !seen[j - w] && p[j - w] >= .3){ seen[j - w] = 1; q[b++] = j - w; } if (Y < h - 1 && !seen[j + w] && p[j + w] >= .3){ seen[j + w] = 1; q[b++] = j + w; }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1; if (b < 12 || sum / b < .5 || Math.min(bw, bh) < 3) continue;
    const e = b * 1.9 / (2 * (bw + bh)) + 1.5; // o modelo devolve a faixa encolhida: devolve o tamanho real
    const X0 = Math.max(0, (x0 - e) * sx), Y0 = Math.max(0, (y0 - e) * sy), X1 = Math.min(img.width, (x1 + 1 + e) * sx), Y1 = Math.min(img.height, (y1 + 1 + e) * sy);
    res.push({ x: X0, y: Y0, w: X1 - X0, h: Y1 - Y0, score: sum / b });
  }
  return res;
}
const area = b => b.w * b.h;
const inter = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/* recorta as letras de uma caixa: separa as cores que tocam a borda (fundo) das que ficam só no meio (letra) */
export function recortar(img, b, outros = []){
  const m = Math.max(4, Math.round(b.h * .14)), x0 = Math.max(0, Math.floor(b.x - m)), y0 = Math.max(0, Math.floor(b.y - m)), x1 = Math.min(img.width, Math.ceil(b.x + b.w + m)), y1 = Math.min(img.height, Math.ceil(b.y + b.h + m)), w = x1 - x0, h = y1 - y0;
  if (w < 6 || h < 6) return null;
  const c = cv(w, h), x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, x0, y0, w, h, 0, 0, w, h);
  const im = x.getImageData(0, 0, w, h), d = im.data, n = w * h, step = Math.max(1, Math.round(Math.sqrt(n / 9000)));
  const N = outros.map(o => [o.x + o.w * .02, o.y + o.h * .1, o.x + o.w * .98, o.y + o.h * .9]), viz = (X, Y) => { for (const o of N) if (X > o[0] && X < o[2] && Y > o[1] && Y < o[3]) return true; return false; };
  const S = []; for (let Y = 0; Y < h; Y += step) for (let X = 0; X < w; X += step){ const i = (Y * w + X) * 4, r = X < m * .8 || Y < m * .8 || X >= w - m * .8 || Y >= h - m * .8; if (r && viz(X + x0, Y + y0)) continue; S.push([d[i], d[i + 1], d[i + 2], r ? 1 : 0]); }
  // k-médias com sementes afastadas
  const K = 6, C = [S[0].slice(0, 3)], dist = (p, q) => { const a = p[0] - q[0], e = p[1] - q[1], f = p[2] - q[2]; return a * a * .9 + e * e * 1.4 + f * f * .7; };
  while (C.length < K){ let best = 0, bi = 0; for (let i = 0; i < S.length; i += 3){ let q = 1e9; for (const k of C) q = Math.min(q, dist(S[i], k)); if (q > best){ best = q; bi = i; } } if (best < 260) break; C.push(S[bi].slice(0, 3)); }
  let lab = new Uint8Array(S.length);
  for (let it = 0; it < 9; it++){
    const A = C.map(() => [0, 0, 0, 0]);
    S.forEach((p, i) => { let q = 1e9, l = 0; C.forEach((k, j) => { const v = dist(p, k); if (v < q){ q = v; l = j; } }); lab[i] = l; const a = A[l]; a[0] += p[0]; a[1] += p[1]; a[2] += p[2]; a[3]++; });
    A.forEach((a, j) => { if (a[3]) C[j] = [a[0] / a[3], a[1] / a[3], a[2] / a[3]]; });
  }
  let nr = 0, ni = 0; const R = C.map(() => 0), I = C.map(() => 0); S.forEach((p, i) => { if (p[3]){ R[lab[i]]++; nr++; } else { I[lab[i]]++; ni++; } });
  const main = R.indexOf(Math.max(...R)), fg = [], bg = [];
  C.forEach((k, j) => { const r = R[j] / Math.max(1, nr), i = I[j] / Math.max(1, ni); if (j !== main && i > .012 && r < i * .42 && r < .16) fg.push(k); else bg.push(k); });
  if (!fg.length) return null;
  // cores do meio do caminho (serrilhado e sombra) são fundo se ficam mais perto do fundo do que da letra mais contrastada
  const far = fg.reduce((a, k) => Math.max(a, Math.min(...bg.map(q => dist(k, q)))), 0), F = fg.filter(k => Math.min(...bg.map(q => dist(k, q))) > far * .22);
  let on = 0;
  for (let i = 0; i < n; i++){
    const p = [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]]; let df = 1e9, db = 1e9; for (const k of F) df = Math.min(df, dist(p, k)); for (const k of bg) db = Math.min(db, dist(p, k));
    const a = Math.sqrt(db) / (Math.sqrt(db) + Math.sqrt(df) + .01), v = Math.max(0, Math.min(1, (a - .32) / .3)); d[i * 4 + 3] = Math.round(255 * v * v * (3 - 2 * v)); if (v > .5) on++;
  }
  if (on / n > .82) return null;
  // apaga na moldura o que não encosta em letra
  const f = Math.max(2, m * .5); for (let Y = 0; Y < h; Y++) for (let X = 0; X < w; X++){ const e = Math.min(X, Y, w - 1 - X, h - 1 - Y); if (e < f && !((X === 0 && x0 === 0))) d[(Y * w + X) * 4 + 3] *= e / f; }
  x.putImageData(im, 0, 0);
  return { x: x0, y: y0, w, h, cv: c };
}
/* faixa ou selo atrás do texto (ex.: tarja branca com a data): vai junto, senão o texto perde o fundo dele */
function tarja(img, b){
  const p = Math.round(b.h * 1.3), x0 = Math.max(0, Math.floor(b.x - p * 3)), y0 = Math.max(0, Math.floor(b.y - p)), x1 = Math.min(img.width, Math.ceil(b.x + b.w + p * 3)), y1 = Math.min(img.height, Math.ceil(b.y + b.h + p)), w = x1 - x0, h = y1 - y0;
  const c = cv(w, h), x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, x0, y0, w, h, 0, 0, w, h);
  const im = x.getImageData(0, 0, w, h), d = im.data, L = Math.round(b.x - x0), T = Math.round(b.y - y0), W = Math.round(b.w), H = Math.round(b.h);
  const px = [], put = (X, Y) => { if (X >= 0 && Y >= 0 && X < w && Y < h){ const i = (Y * w + X) * 4; px.push([d[i], d[i + 1], d[i + 2]]); } };
  for (let X = 0; X < W; X += 2){ put(L + X, T + 1); put(L + X, T + H - 2); }
  if (px.length < 8) return c.width = 0, null;
  const med = k => px.map(q => q[k]).sort((a, e) => a - e)[px.length >> 1], M = [med(0), med(1), med(2)], perto = i => Math.abs(d[i] - M[0]) + Math.abs(d[i + 1] - M[1]) + Math.abs(d[i + 2] - M[2]) < 66;
  if (px.filter(q => Math.abs(q[0] - M[0]) + Math.abs(q[1] - M[1]) + Math.abs(q[2] - M[2]) < 66).length < px.length * .75) return c.width = 0, null;
  const cor = Y => { let k = 0, t = 0; for (let X = Math.max(0, L); X < Math.min(w, L + W); X += 2){ t++; if (perto((Y * w + X) * 4)) k++; } return k / t; };
  let a = T, e = T + H - 1; while (a > 0 && cor(a) > .55) a--; while (e < h - 1 && cor(e) > .55) e++;
  if (a <= 1 || e >= h - 2) return c.width = 0, null; // não termina: é o fundo da arte, não uma tarja
  // tarja de verdade tem borda nítida em cima e embaixo; céu e degradê não têm
  const salto = (Y0, Y1) => { let k = 0, t = 0; for (let X = Math.max(0, L); X < Math.min(w, L + W); X += 2){ const i = (Y0 * w + X) * 4, j = (Y1 * w + X) * 4; t++; if (Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]) > 90) k++; } return k / t; };
  if (salto(Math.max(0, a - 3), Math.min(h - 1, a + 3)) < .7 || salto(Math.max(0, e - 3), Math.min(h - 1, e + 3)) < .7) return c.width = 0, null;
  // acha até onde a faixa vai para os lados pela diferença com o que está acima e abaixo dela
  const mid = [a + 2, e - 2]; let l = L, r = L + W; const dif = X => { let q = 0; for (const Y of mid) for (const Z of [Math.max(0, a - 4), Math.min(h - 1, e + 4)]){ const i = (Y * w + X) * 4, j = (Z * w + X) * 4; q += Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]); } return q / 4; };
  while (l > 0 && dif(l) > 14) l--; while (r < w - 1 && dif(r) > 14) r++;
  const X1 = r - l + 1, Y1 = e - a + 1, o = cv(X1, Y1), z = o.getContext("2d", { willReadFrequently: true }); z.drawImage(c, l, a, X1, Y1, 0, 0, X1, Y1); c.width = 0;
  const oi = z.getImageData(0, 0, X1, Y1), od = oi.data, topo = dif(Math.min(w - 1, L + (W >> 1))) || 1;
  for (let X = 0; X < X1; X++){ const k = X + l < L || X + l > L + W ? Math.max(0, Math.min(1, 1.15 * (1 - (X + l < L ? L - X - l : X + l - L - W) / Math.max(1, X + l < L ? L - l : r - L - W)))) : 1; for (let Y = 0; Y < Y1; Y++) od[(Y * X1 + X) * 4 + 3] = 255 * k * Math.min(1, (Math.min(Y, Y1 - 1 - Y) + 1) / 3); }
  z.putImageData(oi, 0, 0); return topo > 40 ? { x: x0 + l, y: y0 + a, w: X1, h: Y1, cv: o } : null;
}
/* função principal: devolve os elementos da arte que devem ficar na frente */
export async function achar(img){
  const A = await caixas(img, 960), B = await caixas(img, 448), L = A.slice();
  for (const b of B){ const c = L.filter(a => inter(a, b) > area(a) * .6); const cob = c.reduce((s, a) => s + inter(a, b), 0) / area(b); if (cob < .45){ c.forEach(a => L.splice(L.indexOf(a), 1)); L.push(b); } }
  const out = [], alt = Math.max(1, ...L.map(b => b.h));
  for (const b of L.sort((a, c) => a.y - c.y)){
    await new Promise(r => setTimeout(r)); // deixa a tela respirar
    const t = b.h < alt * .6 ? tarja(img, b) : null, e = t || recortar(img, b, L.filter(o => o !== b));
    if (e) out.push({ x: e.x, y: e.y, w: e.w, h: e.h, cv: e.cv, on: true, tipo: t ? "tarja" : "texto" });
  }
  return out;
}
