// 図（SVG）：梁と荷重、Q・M・δ の分布、断面の形
const f1 = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : "-");
const C = { beam: "#1f2a37", load: "#c2410c", Q: "#2563eb", M: "#b91c1c", D: "#15803d", axis: "#94a3b8", dim: "#64748b" };

// ---------------------------------------------------------------- 梁と荷重
// m：部材、axis：'s'（強軸＝紙面の上下）か 'w'（弱軸）。荷重は下向きを正として描く
export function beamFig(m, axis, opt = {}) {
  const W = 360, padL = 24, padR = 24, bw = W - padL - padR;
  const L = m.L > 0 ? m.L : 1;
  const X = (x) => padL + (x / L) * bw;
  const loads = m.loads.filter((l) => l.axis === axis);
  // 分布荷重の高さを揃えるための最大値
  const wOf = (l) => (l.kind === "uniform" || l.kind === "taper" ? l.q * l.b : 0);
  const wmax = Math.max(1e-9, ...loads.map((l) => Math.abs(wOf(l))));
  const pOf = (l) => (l.kind === "point" ? l.P : l.kind === "interval" ? l.q * l.A : 0);
  const pmax = Math.max(1e-9, ...loads.map((l) => Math.abs(pOf(l))));
  let y = 14;
  const rows = [];
  // 分布荷重は1つずつ段に積む
  for (const l of loads.filter((l) => l.kind === "uniform" || l.kind === "taper")) {
    const h = 8 + 18 * Math.abs(wOf(l)) / wmax;
    const neg = wOf(l) < 0;
    let pts;
    if (l.kind === "uniform") pts = [[0, 0], [0, h], [L, h], [L, 0]];
    else {
      const a = Math.max(0, l.sl), b = Math.min(L, l.sl + l.wl), t = l.tl;
      const at = (x) => { if (x < l.sl || x > l.sl + l.wl) return 0; if (x < l.sl + t) return t ? (x - l.sl) / t : 1; if (x > l.sl + l.wl - t) return t ? (l.sl + l.wl - x) / t : 1; return 1; };
      pts = [[a, 0]];
      for (const x of [a, l.sl + t, l.sl + l.wl - t, b]) if (x >= a && x <= b) pts.push([x, h * at(x)]);
      pts.push([b, 0]);
    }
    const poly = pts.map(([x, hh]) => `${X(x).toFixed(1)},${(y + h - hh).toFixed(1)}`).join(" ");
    rows.push(`<polygon points="${poly}" fill="${neg ? "#fde68a" : "#fed7aa"}" stroke="${C.load}" stroke-width="1"/>`);
    rows.push(`<text x="${W - padR}" y="${y + 9}" text-anchor="end" class="fz">${esc(l.name)} ${f1(wOf(l), 2)}kN/m</text>`);
    y += h + 4;
  }
  const beamY = y + 26;
  // 集中荷重（矢印）
  const arrows = [];
  for (const l of loads.filter((l) => l.kind === "point" || l.kind === "interval")) {
    const xs = l.kind === "point" ? [l.x] : Array.from({ length: Math.max(0, Math.trunc(l.n)) }, (_, k) => L * (k + 1) / (Math.trunc(l.n) + 1));
    const p = pOf(l);
    const len = 10 + 14 * Math.abs(p) / pmax;
    for (const x of xs) {
      if (!(x > 0 && x <= L)) continue;
      const xx = X(x);
      const up = p < 0;
      const y0 = beamY - 3 - len, y1 = beamY - 3;
      arrows.push(`<line x1="${xx}" y1="${y0}" x2="${xx}" y2="${y1}" stroke="${C.load}" stroke-width="2"/>`);
      arrows.push(up ? `<path d="M${xx - 4},${y0 + 6} L${xx},${y0} L${xx + 4},${y0 + 6}" fill="none" stroke="${C.load}" stroke-width="2"/>`
        : `<path d="M${xx - 4},${y1 - 6} L${xx},${y1} L${xx + 4},${y1 - 6}" fill="none" stroke="${C.load}" stroke-width="2"/>`);
    }
    const x0 = xs.find((x) => x > 0 && x <= L);
    if (x0 != null) arrows.push(`<text x="${Math.min(W - 40, X(x0) + 5)}" y="${beamY - 8 - len}" class="fz">${esc(l.name)} ${f1(p, 1)}kN</text>`);
  }
  const H = beamY + 34;
  const sup = (x) => `<path d="M${x},${beamY + 3} l-7,11 h14 z" fill="#fff" stroke="${C.beam}" stroke-width="1.5"/><line x1="${x - 10}" y1="${beamY + 17}" x2="${x + 10}" y2="${beamY + 17}" stroke="${C.beam}"/>`;
  const empty = loads.length ? "" : `<text x="${W / 2}" y="${beamY - 14}" text-anchor="middle" class="fz mute">${axis === "s" ? "強軸" : "弱軸"}方向の荷重はありません</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="fig beamfig" role="img" aria-label="梁と荷重">
    ${rows.join("")}${arrows.join("")}${empty}
    <line x1="${padL}" y1="${beamY}" x2="${W - padR}" y2="${beamY}" stroke="${C.beam}" stroke-width="4" stroke-linecap="round"/>
    ${sup(padL)}${sup(W - padR)}
    <text x="${W / 2}" y="${H - 2}" text-anchor="middle" class="fz">L = ${Number(m.L) || 0} mm（両端ピン）</text>
  </svg>`;
}

// ---------------------------------------------------------------- スパンの図
// 支点間距離 L、両端ピン、横座屈を考えるときは横補剛の位置と間隔 lb
export function spanFig(m) {
  const W = 360, padL = 28, padR = 28, bw = W - padL - padR;
  const L = m.L > 0 ? m.L : 0;
  const X = (x) => padL + (L ? x / L : 0) * bw;
  const by = 46;
  const out = [];
  // 梁と支点
  out.push(`<line x1="${padL}" y1="${by}" x2="${W - padR}" y2="${by}" stroke="${C.beam}" stroke-width="5" stroke-linecap="round"/>`);
  const sup = (x) => `<circle cx="${x}" cy="${by + 5}" r="2.5" fill="#fff" stroke="${C.beam}" stroke-width="1.5"/><path d="M${x},${by + 7} l-8,12 h16 z" fill="#fff" stroke="${C.beam}" stroke-width="1.5"/><line x1="${x - 12}" y1="${by + 21}" x2="${x + 12}" y2="${by + 21}" stroke="${C.beam}" stroke-width="1.5"/>`;
  out.push(sup(padL), sup(W - padR));
  out.push(`<text x="${padL}" y="${by + 36}" text-anchor="middle" class="fz mute">ピン</text><text x="${W - padR}" y="${by + 36}" text-anchor="middle" class="fz mute">ピン</text>`);
  // 寸法線 L
  const dy = by + 54;
  const tick = (x) => `<line x1="${x}" y1="${dy - 6}" x2="${x}" y2="${dy + 6}" stroke="${C.dim}"/>`;
  out.push(`<line x1="${padL}" y1="${dy}" x2="${W - padR}" y2="${dy}" stroke="${C.dim}"/>${tick(padL)}${tick(W - padR)}`);
  out.push(`<rect x="${W / 2 - 62}" y="${dy - 10}" width="124" height="20" rx="4" fill="#fff"/><text x="${W / 2}" y="${dy + 5}" text-anchor="middle" class="fz" font-weight="700">L = ${L ? L : "?"} mm</text>`);
  // 横補剛
  let H = dy + 16;
  if (m.fb.on && L) {
    const lb = m.fb.mode === "value" && m.fb.lb > 0 ? m.fb.lb : L;
    const xs = [];
    for (let x = lb; x < L - 1e-6 && xs.length < 60; x += lb) xs.push(x);
    for (const x of xs) {
      const xx = X(x).toFixed(1);
      out.push(`<line x1="${xx}" y1="${by - 14}" x2="${xx}" y2="${by + 2}" stroke="#0369a1" stroke-width="3"/><circle cx="${xx}" cy="${by - 16}" r="3" fill="#0369a1"/>`);
    }
    const x1 = xs.length ? xs[0] : L;
    const ly = by - 28;
    out.push(`<line x1="${padL}" y1="${ly}" x2="${X(x1)}" y2="${ly}" stroke="#0369a1" marker-start="url(#sa)" marker-end="url(#sa)"/>`);
    out.push(`<text x="${(padL + X(x1)) / 2}" y="${ly - 5}" text-anchor="middle" class="fz" fill="#0369a1">lb = ${lb} mm</text>`);
    out.push(`<text x="${W - padR}" y="${ly - 5}" text-anchor="end" class="fz" fill="#0369a1">${xs.length ? `横補剛 ${xs.length} か所` : "横補剛なし（lb = L）"}</text>`);
  } else {
    out.push(`<text x="${W / 2}" y="${by - 16}" text-anchor="middle" class="fz mute">横座屈を考えない（床などで上フランジが止まっている）</text>`);
  }
  return `<svg viewBox="0 0 ${W} ${H}" class="fig" role="img" aria-label="スパンの図">
    <defs><marker id="sa" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#0369a1"/></marker></defs>
    ${out.join("")}</svg>`;
}

// ---------------------------------------------------------------- 分布の図
// x：位置(mm)、y：値（エンジンの単位）、k：表示単位への倍率、down：正の値を下に描く
// defl：たわみの図（元の直線を点線、たわんだ線を黒の線で。塗りなし）
export function chart(x, y, { k = 1, unit = "", color = "#000", label = "", down = false, digits = 1, L, defl = false } = {}) {
  const W = 360, pl = 8, pr = 8, pt = 22, pb = 22;
  const n = y.length;
  let hi = 0, lo = 0, ihi = 0, ilo = 0;
  for (let i = 0; i < n; i++) { if (y[i] > hi) { hi = y[i]; ihi = i; } if (y[i] < lo) { lo = y[i]; ilo = i; } }
  const span = hi - lo;
  // 値のある側だけに高さを使う（正負の両方があれば、その割合で分ける）
  const plotH = span > 0 ? Math.max(40, Math.min(90, 90 * (span / Math.max(Math.abs(hi), Math.abs(lo))) / 1.4)) : 30;
  const H = pt + plotH + pb;
  const s = span > 0 ? plotH / span : 0;
  const top = down ? -lo : hi; // 図の上端に来る値（down のときは符号を逆に描く）
  const Y = (v) => pt + (top - (down ? -v : v)) * s;
  const zy = span > 0 ? Y(0) : pt + plotH / 2;
  const Lx = L ?? x[n - 1];
  const X = (v) => pl + (v / Lx) * (W - pl - pr);
  const step = Math.max(1, Math.floor(n / 300));
  let d = `M${X(x[0]).toFixed(1)},${zy.toFixed(1)}`;
  for (let i = 0; i < n; i += step) d += ` L${X(x[i]).toFixed(1)},${Y(y[i]).toFixed(1)}`;
  d += ` L${X(x[n - 1]).toFixed(1)},${Y(y[n - 1]).toFixed(1)} L${X(x[n - 1]).toFixed(1)},${zy.toFixed(1)} Z`;
  const mark = (i) => {
    const vx = X(x[i]), vy = Y(y[i]);
    const anchor = vx > W * 0.7 ? "end" : vx < W * 0.3 ? "start" : "middle";
    const below = vy >= zy;
    const ty = below ? Math.min(H - 3, vy + 13) : Math.max(pt - 4, vy - 5);
    return `<circle cx="${vx}" cy="${vy}" r="3" fill="${color}"/><text x="${vx}" y="${ty}" text-anchor="${anchor}" class="fz b" fill="${color}">${f1(y[i] * k, digits)} ${unit}</text>`;
  };
  // 最大と最小（逆向きの値が最大の1割以上あるときだけ、両方に値を書く）
  const big = Math.max(hi, -lo);
  const marks = big > 0 ? [hi >= -lo ? ihi : ilo, ...(Math.min(hi, -lo) > big * 0.1 ? [hi >= -lo ? ilo : ihi] : [])].map(mark).join("") : `<text x="${W / 2}" y="${zy - 6}" text-anchor="middle" class="fz mute">0</text>`;
  return `<svg viewBox="0 0 ${W} ${H.toFixed(0)}" class="fig chart" role="img" aria-label="${esc(label)}">
    <text x="${pl}" y="12" class="fz b" fill="${color}">${esc(label)}</text>
    ${defl
      ? `<line x1="${pl}" y1="${zy}" x2="${W - pr}" y2="${zy}" stroke="#64748b" stroke-width="1.5" stroke-dasharray="5 4"/><path d="${d.replace(/ L[\d.]+,[\d.]+ Z$/, "")}" fill="none" stroke="${color}" stroke-width="2"/>`
      : `<path d="${d}" fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-width="1.6"/><line x1="${pl}" y1="${zy}" x2="${W - pr}" y2="${zy}" stroke="#1f2a37" stroke-width="1.5"/>`}
    ${marks}
  </svg>`;
}

// ---------------------------------------------------------------- 断面の形
// def：断面一覧の1件（H形鋼は size、それ以外は name から寸法を読む）
export function sectionFig(def, { big = false } = {}) {
  const W = big ? 220 : 120, H = big ? 200 : 110, cx = W / 2, cy = H / 2 - (big ? 4 : 0);
  const R = (big ? 150 : 80);
  const nums = (s) => (String(s).match(/[\d.]+/g) || []).map(Number);
  let shape = "", dims = [];
  const g = def.group || (def.kind === "h" ? "h" : "box");
  const name = def.size || def.name || def.label || "";
  const d = nums(name.replace(/^h-/, ""));
  const fit = (h, b) => R / Math.max(h, b, 1);
  if (g === "h" || def.kind === "h") {
    const [Hh, B, tw, tf] = def.kind === "h" ? [def.H, def.B, def.tw, def.tf] : d;
    const k = fit(Hh, B), h = Hh * k, b = B * k, w = Math.max(1.5, tw * k), f = Math.max(1.5, tf * k);
    shape = `<path d="M${cx - b / 2},${cy - h / 2} h${b} v${f} h${-(b - w) / 2} v${h - 2 * f} h${(b - w) / 2} v${f} h${-b} v${-f} h${(b - w) / 2} v${-(h - 2 * f)} h${-(b - w) / 2} z"/>`;
    dims = [`H=${Hh}`, `B=${B}`];
  } else if (g === "box") {
    const [A, B, t] = d.length >= 3 ? d : [d[0], d[0], d[1]];
    const k = fit(A, B), h = A * k, b = B * k, tt = Math.max(1.5, t * k);
    shape = `<path fill-rule="evenodd" d="M${cx - b / 2},${cy - h / 2} h${b} v${h} h${-b} z M${cx - b / 2 + tt},${cy - h / 2 + tt} v${h - 2 * tt} h${b - 2 * tt} v${-(h - 2 * tt)} z"/>`;
  } else if (g === "angle") {
    const [A, B, t] = d.length >= 3 ? d : [d[0], d[0], d[1]];
    const k = fit(A, B), h = A * k, b = B * k, tt = Math.max(1.5, t * k);
    shape = `<path d="M${cx - b / 2},${cy - h / 2} v${h} h${b} v${-tt} h${-(b - tt)} v${-(h - tt)} z"/>`;
  } else if (g === "channel") {
    const [Hh, B, t1, t2] = d;
    const k = fit(Hh, B), h = Hh * k, b = B * k, w = Math.max(1.5, t1 * k), f = Math.max(1.5, t2 * k);
    shape = `<path d="M${cx - b / 2},${cy - h / 2} h${b} v${f} h${-(b - w)} v${h - 2 * f} h${b - w} v${f} h${-b} z"/>`;
  } else if (g === "lip") {
    const [Hh, B, Cc, t] = d;
    const k = fit(Hh, B), h = Hh * k, b = B * k, c = Cc * k, tt = Math.max(1.2, t * k);
    shape = `<path d="M${cx + b / 2},${cy - h / 2 + c} V${cy - h / 2} H${cx - b / 2} V${cy + h / 2} H${cx + b / 2} V${cy + h / 2 - c}" fill="none" stroke="currentColor" stroke-width="${tt}"/>`;
  }
  const ax = big ? `
    <line x1="8" y1="${cy}" x2="${W - 8}" y2="${cy}" stroke="${C.Q}" stroke-dasharray="4 3"/><text x="${W - 6}" y="${cy - 4}" text-anchor="end" class="fz" fill="${C.Q}">x（強軸）</text>
    <line x1="${cx}" y1="6" x2="${cx}" y2="${H - 14}" stroke="${C.M}" stroke-dasharray="4 3"/><text x="${cx + 4}" y="14" class="fz" fill="${C.M}">y（弱軸）</text>` : "";
  return `<svg viewBox="0 0 ${W} ${H}" class="fig secfig ${big ? "big" : ""}" role="img" aria-label="断面の形"><g fill="#475569" color="#475569">${shape}</g>${ax}</svg>`;
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ---------------------------------------------------------------- 荷重を入れるときの図
// 入力している荷重 l を、梁（両端ピン、長さ L）の上に、入力欄と同じ記号と値の寸法つきで描く。
// 画面の x 位置 ⇔ 梁の位置（mm）の変換に使う値を data-x0・data-x1・data-l に持たせる（タップで位置を決めるため）。
export function loadFig(l, L) {
  const W = 360, padL = 30, padR = 30, bw = W - padL - padR;
  const Lm = L > 0 ? L : 1;
  const X = (x) => padL + Math.max(0, Math.min(1, x / Lm)) * bw;
  const col = "#c2410c";
  const fin = (v) => Number.isFinite(v);
  const v2 = (v, d = 2) => (fin(v) ? String(+v.toFixed(d)) : "?");
  const by = 92; // 梁の高さ
  const out = [];
  const dim = (x0, x1, y, text, color = "#475569") => {
    if (!(x1 > x0 + 1)) return;
    out.push(`<line x1="${x0}" y1="${y}" x2="${x1}" y2="${y}" stroke="${color}" marker-start="url(#la)" marker-end="url(#la)"/>`);
    out.push(`<line x1="${x0}" y1="${y - 5}" x2="${x0}" y2="${y + 5}" stroke="${color}"/><line x1="${x1}" y1="${y - 5}" x2="${x1}" y2="${y + 5}" stroke="${color}"/>`);
    out.push(`<text x="${(x0 + x1) / 2}" y="${y - 4}" text-anchor="middle" class="fz" fill="${color}">${text}</text>`);
  };
  const arrowDown = (x, y0, y1, w = 2.2) => `<line x1="${x}" y1="${y0}" x2="${x}" y2="${y1 - 6}" stroke="${col}" stroke-width="${w}"/><path d="M${x - 5},${y1 - 8} L${x},${y1} L${x + 5},${y1 - 8} z" fill="${col}"/>`;
  let H = by + 62;
  if (l.kind === "uniform" || l.kind === "taper") {
    const w = l.q * l.b;
    let a = 0, b = Lm, t = 0;
    if (l.kind === "taper") { a = l.sl; b = l.sl + l.wl; t = l.tl; }
    const top = by - 56;
    const k = (x) => (l.kind === "uniform" ? 1 : x < a || x > b ? 0 : x < a + t ? (t ? (x - a) / t : 1) : x > b - t ? (t ? (b - x) / t : 1) : 1);
    const xs = l.kind === "uniform" ? [0, Lm] : [a, a + t, b - t, b].filter((x) => fin(x));
    const pts = [[X(xs[0]), by - 4], ...xs.map((x) => [X(x), by - 4 - (by - 4 - top) * k(x)]), [X(xs[xs.length - 1]), by - 4]];
    if (pts.every(([x, y]) => fin(x) && fin(y))) out.push(`<polygon points="${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}" fill="#fed7aa" stroke="${col}" stroke-width="1.5"/>`);
    for (let i = 0; i <= 10; i++) { const x = (Lm * i) / 10, kk = k(x); if (kk > 0.05) out.push(arrowDown(X(x), by - 4 - (by - 4 - top) * kk, by - 4, 1.4)); }
    out.push(`<text x="${W / 2}" y="${top - 8}" text-anchor="middle" class="fz b" fill="${col}">w = q × b = ${v2(l.q)} × ${v2(l.b)} = ${v2(w)} kN/m</text>`);
    if (l.kind === "taper") {
      dim(X(0), X(a), by + 44, `始まる位置 ${v2(a, 0)}`);
      dim(X(a), X(a + t), by + 70, `変化 ${v2(t, 0)}`);
      dim(X(a), X(b), by + 96, `荷重の長さ ${v2(l.wl, 0)}`);
      H = by + 104;
    }
  } else if (l.kind === "point") {
    const ok = fin(l.x) && l.x > 0 && l.x <= Lm;
    const xx = X(fin(l.x) ? l.x : 0);
    if (fin(l.P) && l.P < 0) out.push(`<line x1="${xx}" y1="${by + 4}" x2="${xx}" y2="${by + 40}" stroke="${col}" stroke-width="2.6"/><path d="M${xx - 6},${by + 13} L${xx},${by + 3} L${xx + 6},${by + 13} z" fill="${col}"/>`);
    else out.push(arrowDown(xx, by - 56, by - 4, 2.6));
    out.push(`<text x="${Math.min(W - 70, Math.max(70, xx))}" y="${by - 62}" text-anchor="middle" class="fz b" fill="${col}">P = ${v2(l.P, 1)} kN</text>`);
    dim(X(0), xx, by + 40, `x = ${v2(l.x, 0)} mm`, ok ? "#475569" : "#b91c1c");
    out.push(`<text x="${W / 2}" y="${by + 58}" text-anchor="middle" class="fz mute">梁の上をタップすると、その位置を x に入れます</text>`);
  } else if (l.kind === "interval") {
    const n = Math.max(0, Math.trunc(l.n));
    const P = l.q * l.A;
    const xs = Array.from({ length: Math.min(n, 30) }, (_, i) => (Lm * (i + 1)) / (n + 1));
    for (const x of xs) out.push(arrowDown(X(x), by - 50, by - 4, 2.2));
    out.push(`<text x="${W / 2}" y="${by - 58}" text-anchor="middle" class="fz b" fill="${col}">P = q × A = ${v2(l.q)} × ${v2(l.A)} = ${v2(P)} kN（${n} か所）</text>`);
    if (n >= 1) dim(X(0), X(xs[0]), by + 40, `L/${n + 1} = ${v2(Lm / (n + 1), 0)}`);
  }
  // 梁と支点、スパン
  const sup = (x) => `<path d="M${x},${by + 3} l-7,11 h14 z" fill="#fff" stroke="#1f2a37" stroke-width="1.5"/>`;
  out.push(`<line x1="${padL}" y1="${by}" x2="${W - padR}" y2="${by}" stroke="#1f2a37" stroke-width="5" stroke-linecap="round"/>${sup(padL)}${sup(W - padR)}`);
  out.push(`<text x="${W - padR}" y="${by + 26}" text-anchor="end" class="fz mute">L = ${v2(L, 0)} mm</text>`);
  return `<svg viewBox="0 0 ${W} ${H}" class="fig loadfig" data-x0="${padL}" data-x1="${W - padR}" data-l="${Lm}" data-w="${W}" role="img" aria-label="荷重の図">
    <defs><marker id="la" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#475569"/></marker></defs>
    ${out.join("")}</svg>`;
}

// 負担幅の図（平面）：床の q（kN/m²）が、幅 b の帯の分だけ梁にかかる → w = q × b
export function tribFig(l) {
  const W = 360, H = 124, b = Number.isFinite(l.b) && l.b > 0 ? l.b : 0;
  const bh = Math.max(10, Math.min(60, b * 18));
  const cy = 66;
  return `<svg viewBox="0 0 ${W} ${H}" class="fig" role="img" aria-label="負担幅の図">
    <rect x="30" y="6" width="${W - 60}" height="${H - 12}" fill="#f1f5f9" stroke="#cbd5e1"/>
    <rect x="30" y="${cy - bh / 2}" width="${W - 60}" height="${bh}" fill="#fed7aa" opacity=".8"/>
    <line x1="30" y1="${cy}" x2="${W - 30}" y2="${cy}" stroke="#1f2a37" stroke-width="4"/>
    <text x="40" y="20" class="fz mute">床（平面）　q = ${Number.isFinite(l.q) ? +l.q.toFixed(3) : "?"} kN/m²</text>
    <line x1="${W - 44}" y1="${cy - bh / 2}" x2="${W - 44}" y2="${cy + bh / 2}" stroke="#c2410c" marker-start="url(#tb)" marker-end="url(#tb)"/>
    <rect x="${W - 168}" y="${cy - bh / 2 - 19}" width="118" height="16" rx="3" fill="#fff"/><text x="${W - 52}" y="${cy - bh / 2 - 7}" text-anchor="end" class="fz b" fill="#c2410c">負担幅 b = ${+b.toFixed(3)} m</text>
    <text x="40" y="${H - 12}" class="fz mute">梁（太線）は、色の帯の範囲の床の荷重を受けます</text>
    <defs><marker id="tb" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#c2410c"/></marker></defs>
  </svg>`;
}

// 荷重の種類・向きを選ぶボタンの小さな絵
export function kindIcon(k) {
  const c = "#c2410c", beam = `<line x1="6" y1="30" x2="58" y2="30" stroke="#1f2a37" stroke-width="3"/>`;
  const ar = (x, y0) => `<line x1="${x}" y1="${y0}" x2="${x}" y2="25" stroke="${c}" stroke-width="2"/><path d="M${x - 3},23 L${x},28 L${x + 3},23 z" fill="${c}"/>`;
  const body = {
    uniform: `<rect x="6" y="8" width="52" height="12" fill="#fed7aa" stroke="${c}"/>${[12, 24, 36, 48].map((x) => ar(x, 20)).join("")}`,
    point: ar(32, 6),
    interval: [19, 32, 45].map((x) => ar(x, 8)).join(""),
    taper: `<polygon points="10,20 20,8 44,8 54,20" fill="#fed7aa" stroke="${c}"/>${[20, 32, 44].map((x) => ar(x, 20)).join("")}`,
  }[k] || "";
  return `<svg viewBox="0 0 64 36" class="kicon">${body}${beam}</svg>`;
}
export function axisIcon(ax) {
  const c = "#c2410c";
  const h = `<path d="M14,6 h20 v3 h-8.5 v18 h8.5 v3 h-20 v-3 h8.5 v-18 h-8.5 z" fill="#64748b"/>`;
  const ar = ax === "s"
    ? `<line x1="24" y1="-2" x2="24" y2="4" stroke="${c}" stroke-width="2"/><path d="M20,2 L24,6 L28,2 z" fill="${c}"/>`
    : `<line x1="48" y1="18" x2="38" y2="18" stroke="${c}" stroke-width="2"/><path d="M40,14 L36,18 L40,22 z" fill="${c}"/>`;
  return `<svg viewBox="0 -4 52 38" class="kicon">${h}${ar}</svg>`;
}
