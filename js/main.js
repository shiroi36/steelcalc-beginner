// 画面の操作。入力 → XML → 計算（別スレッド）→ 結果・図・解説
import { KINDS, AXES, sampleMember, newLoad, newId, validate, toXml, fromXml, BAD_NAME, numStr } from "./model.js";
import { evaluate } from "./engine/expr.js";
import { sectionFromTag } from "./engine/fromxml.js";
import { parseXml } from "./engine/xml.js";
import { beamFig, chart, sectionFig, spanFig, loadFig, tribFig, kindIcon, axisIcon } from "./figs.js";
import { explain } from "./explain.js";
import { TERMS } from "./glossary.js";
import { createViewer } from "./view3d.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const n = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : "-");
const KEY = "steelcalc-beginner-v1";

// ---------------------------------------------------------------- データ
let SECS = { groups: [], sections: [] };
let TEMPLATE = "";
let state = null; // { members, cur, customSecs }
const cur = () => state.members[state.cur];

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "null");
    if (s && Array.isArray(s.members) && s.members.length) return s;
  } catch { /* 壊れていたら作り直す */ }
  return { members: [sampleMember()], cur: 0, customSecs: [] };
}
let saveT = 0;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => localStorage.setItem(KEY, JSON.stringify(state)), 200);
}

// 断面：一覧（ひな形の171件）＋ 追加した断面
function customDef(c) {
  if (c.kind === "h") return { key: c.key, group: "h", custom: true, label: `H-${c.H}×${c.B}×${c.tw}×${c.tf}`, size: `h-${[c.H, c.B, c.tw, c.tf, c.r].map(numStr).join("x")}`, src: c };
  return { key: c.key, group: c.group || "box", custom: true, label: c.name, name: c.name, src: c };
}
function allSecs() { return [...state.customSecs.map(customDef), ...SECS.sections]; }
function findSec(key) {
  const k = String(key).toLowerCase().trim();
  return allSecs().find((s) => s.key.toLowerCase() === k) ?? null;
}
// 断面の性能（表示用。計算エンジンの断面の読み方そのもの）
const propCache = new Map();
function secProps(def) {
  if (!def) return null;
  const id = def.key + "|" + (def.size || def.name) + "|" + JSON.stringify(def.src || "");
  if (!propCache.has(id)) {
    try {
      const xml = def.custom ? sectionXmlOf(def.src) : null;
      const el = xml ? parseXml(xml) : { tag: "section", attrs: def.size ? { size: def.size } : { size: "manual", name: def.name, fbdeg: def.fbdeg, A: def.A, Ix: def.Ix, Iy: def.Iy, Zx: def.Zx, Zy: def.Zy, ib: def.ib }, children: [def.key] };
      propCache.set(id, sectionFromTag(el));
    } catch { propCache.set(id, null); }
  }
  return propCache.get(id);
}
function sectionXmlOf(c) {
  if (c.kind === "h") return `<section size="h-${[c.H, c.B, c.tw, c.tf, c.r].map(numStr).join("x")}">${c.key}</section>`;
  return `<section size="manual" name="x" fbdeg="${numStr(c.fbdeg)}" A="${numStr(c.A)}*100" Ix="${numStr(c.Ix)}*10000" Iy="${numStr(c.Iy)}*10000" Zx="${numStr(c.Zx)}*1000" Zy="${numStr(c.Zy)}*1000" ib="${numStr(c.ib)}*10">${c.key}</section>`;
}

// ---------------------------------------------------------------- 3D 図
let viewer = null;
function upd3d() {
  updFbfc();
  if (!viewer) return;
  const m = cur(), def = findSec(m.secKey);
  try { viewer.update(m, def, secProps(def), lastRes); } catch (e) { console.error(e); }
}

// ---------------------------------------------------------------- スパン欄の fb・fc（計算結果の値を出すだけ。ここでは計算しない）
function updFbfc() {
  const el = $("#fbfc"), m = cur(), r = lastRes;
  if (!r) { el.innerHTML = `<p class="hint">fb・fc は、断面と鋼材を選ぶと表示されます。</p>`; return; }
  const lb = r.how?.deg ? r.how.lb2 : null;
  const why = r.how?.deg
    ? `横補剛の間隔 lb = ${n(lb, 0)} mm で計算${r.how.manual ? "（追加した断面：fb = fbdeg × ft）" : ""}`
    : "横座屈を考えないので fb = fc = ft";
  el.innerHTML = `<div class="fbfcIn"><div><span>許容曲げ応力度</span><b>fb = ${n(r.fb, 1)}</b></div><div><span>許容圧縮応力度</span><b>fc = ${n(r.fc, 1)}</b></div><small>N/mm²・${r.islong ? "長期" : "短期"}・${esc(r.steel?.name ?? (m.steel || "").toUpperCase())}。${why}。スパンや断面を変えると変わります。</small></div>`;
}

// ---------------------------------------------------------------- 計算（Web Worker）
const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
let reqId = 0, lastRes = null, lastErr = "", busy = false, calcT = 0, pickedCase = 0;
worker.onmessage = (ev) => {
  const { id, ok, results, error } = ev.data;
  if (id !== reqId) return; // 古い計算の結果は捨てる
  busy = false;
  if (ok) { lastRes = results[0]; lastErr = ""; } else { lastRes = null; lastErr = error; }
  renderResult();
  upd3d();
};
function schedule() {
  save();
  clearTimeout(calcT);
  const m = cur();
  const v = validate(m, findSec);
  renderMsgs(v);
  if (!v.ok) { lastRes = null; lastErr = ""; busy = false; renderResult(v); return; }
  busy = true;
  renderBar();
  calcT = setTimeout(() => {
    const xml = toXml([m], state.customSecs, TEMPLATE);
    worker.postMessage({ id: ++reqId, xml });
  }, 300);
}

// ---------------------------------------------------------------- 1〜3 の入力欄
function bindNum(el, get, set) {
  el.addEventListener("input", () => {
    const s = el.value.trim();
    let v = NaN;
    try { v = s === "" ? NaN : evaluate(s); } catch { v = NaN; }
    el.classList.toggle("bad", !Number.isFinite(v));
    set(v);
    onChange();
  });
  el._sync = () => { const v = get(); if (document.activeElement !== el) el.value = Number.isFinite(v) ? numStr(v) : el.value; };
}
function seg(el, get, set) {
  el.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (!b) return;
    set(b.dataset.v);
    onChange();
  });
  el._sync = () => el.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === get()));
}
function initForm() {
  $("#fName").addEventListener("input", (e) => { cur().name = e.target.value; $("#memberName").textContent = cur().name || "（名前なし）"; onChange(); });
  bindNum($("#fL"), () => cur().L, (v) => { const m = cur(); if (m.fb.mode === "L") m.fb.lb = v; m.L = v; });
  seg($("#fSteel"), () => cur().steel, (v) => (cur().steel = v));
  seg($("#fTerm"), () => cur().term, (v) => (cur().term = v));
  seg($("#fFb"), () => (cur().fb.on ? "on" : "off"), (v) => (cur().fb.on = v === "on"));
  seg($("#fLbMode"), () => cur().fb.mode, (v) => { const m = cur(); m.fb.mode = v; if (v === "L") m.fb.lb = m.L; });
  bindNum($("#fLb"), () => cur().fb.lb, (v) => (cur().fb.lb = v));
  bindNum($("#fN"), () => cur().N, (v) => (cur().N = v));
  $("#secBtn").addEventListener("click", () => openSecPicker());
  $("#addLoad").addEventListener("click", () => { const L = newLoad("uniform"); cur().loads.push(L); onChange(); openLoad(L.id); });
  $("#loadList").addEventListener("click", (e) => { const b = e.target.closest("[data-load]"); if (b) openLoad(b.dataset.load); });
  $("#memberBtn").addEventListener("click", openMembers);
  $("#menuBtn").addEventListener("click", openMenu);
  $("#bar").addEventListener("click", () => openPop("popRes"));
  document.addEventListener("click", (e) => {
    const o = e.target.closest("[data-pop]"); if (o) { openPop(o.dataset.pop); return; }
    const c = e.target.closest("[data-popclose]"); if (c) { closePop(c.closest(".popup")); return; }
    if (e.target.classList?.contains("popup")) closePop(e.target); // 外側（暗い所）を押しても閉じる
  });
  initSteps();
  placeCards();
  PHONE.addEventListener("change", placeCards);
  $("#discLink").addEventListener("click", () => openDisclaimer(false));
  let seen = null; try { seen = localStorage.getItem(DISC_KEY); } catch {}
  if (!seen) openDisclaimer(true);
  document.addEventListener("click", (e) => { const t = e.target.closest(".term[data-term]"); if (t) { e.preventDefault(); openGlossary(t.dataset.term); } });
  $("#res").addEventListener("click", (e) => { const b = e.target.closest("[data-case]"); if (b) { pickedCase = Number(b.dataset.case); renderResult(); } });
  $("#sheetClose").addEventListener("click", closeSheet);
  $("#sheet").addEventListener("click", (e) => { if (e.target.id === "sheet") closeSheet(); });
  $("#fileIn").addEventListener("change", importFile);
}
// ---------------------------------------------------------------- 入力の項目を1つずつ見せる（← プルダウン →）
const STEPS = [["cMember", "部材と断面"], ["cLoad", "荷重"]]; // 結果・解説はポップアップ（openPop）
function openPop(id) {
  document.querySelectorAll(".popup").forEach((p) => (p.hidden = p.id !== id));
  const p = document.getElementById(id);
  p.querySelector(".popBody").scrollTop = 0;
  document.querySelectorAll("#phNav [data-pop]").forEach((b) => b.classList.toggle("on", b.dataset.pop === id));
  setHalf(p.classList.contains("half"));
}
function closePop(p) {
  p.hidden = true;
  document.querySelectorAll("#phNav [data-pop]").forEach((b) => b.classList.remove("on"));
  setHalf(false);
}
// 入力のポップアップ（下半分）を開いている間は、3D図を上半分に縮めて全体が見えるように合わせ直す
function setHalf(on) {
  if (document.body.classList.contains("halfopen") === on) return;
  document.body.classList.toggle("halfopen", on);
  requestAnimationFrame(() => requestAnimationFrame(() => viewer?.refit?.()));
}
// スマホ（横幅900px未満）では「部材と断面」「荷重」をポップアップの中へ、PC では元の場所へ
const PHONE = window.matchMedia("(max-width: 899px)");
function placeCards() {
  const foot = document.getElementById("stepFoot");
  for (const [card, pop] of [["cMember", "popMember"], ["cLoad", "popLoad"]]) {
    const c = document.getElementById(card);
    if (PHONE.matches) { document.querySelector(`#${pop} .popBody`).appendChild(c); c.hidden = false; }
    else foot.parentNode.insertBefore(c, foot);
  }
  if (!PHONE.matches) { document.querySelectorAll(".popup.half").forEach((p) => (p.hidden = true)); setHalf(false); goStep(step, true); }
}
const STEP_KEY = "steelcalc-beginner-step";
let step = 0;
function initSteps() {
  const sel = document.getElementById("stepSel");
  sel.innerHTML = STEPS.map(([, t], i) => `<option value="${i}">${i + 1}. ${esc(t)}</option>`).join("");
  sel.addEventListener("change", () => goStep(Number(sel.value)));
  const onClick = (e) => { const b = e.target.closest("[data-step]"); if (b && !b.disabled) goStep(step + Number(b.dataset.step)); };
  document.getElementById("stepNav").addEventListener("click", onClick);
  document.getElementById("stepFoot").addEventListener("click", onClick);
  const saved = Number(localStorage.getItem(STEP_KEY));
  goStep(Number.isInteger(saved) ? saved : 0, true);
}
function goStep(i, quiet) {
  step = Math.max(0, Math.min(STEPS.length - 1, i));
  STEPS.forEach(([id], k) => { document.getElementById(id).hidden = !PHONE.matches && k !== step; });
  document.getElementById("stepSel").value = String(step);
  const prev = STEPS[step - 1], next = STEPS[step + 1];
  document.querySelectorAll("#stepNav [data-step]").forEach((b) => (b.disabled = b.dataset.step === "-1" ? !prev : !next));
  document.getElementById("stepFoot").innerHTML =
    (prev ? `<button type="button" class="stepgo back" data-step="-1">← ${step}. ${esc(prev[1])}</button>` : "<span></span>") +
    (next ? `<button type="button" class="stepgo" data-step="1">${step + 2}. ${esc(next[1])} →</button>` : "<span></span>");
  try { localStorage.setItem(STEP_KEY, String(step)); } catch {}
  if (!quiet) document.getElementById("stepNav").scrollIntoView({ block: "nearest" });
}

function syncForm() {
  const m = cur();
  $("#fName").value = m.name;
  $("#memberName").textContent = m.name || "（名前なし）";
  for (const id of ["#fL", "#fLb", "#fN"]) { const el = $(id); el.classList.remove("bad"); el.value = ""; el._sync(); }
  for (const id of ["#fSteel", "#fTerm", "#fFb", "#fLbMode"]) $(id)._sync();
  renderLive();
}
function onChange() {
  for (const id of ["#fSteel", "#fTerm", "#fFb", "#fLbMode"]) $(id)._sync();
  $("#fLb")._sync();
  renderLive();
  schedule();
}

// 入力に合わせて変わる部分（断面、荷重の一覧、梁の図、ヒント）
function renderLive() {
  const m = cur();
  $("#hTerm").innerHTML = m.term === "sustained"
    ? "長期：固定荷重・積載荷重など、いつもかかる荷重で検討します（許容応力度 = F/1.5）。"
    : "短期：風・地震など、ときどきかかる荷重を含めて検討します（許容応力度 = F）。";
  $("#lbBox").hidden = !m.fb.on;
  $("#lbVal").hidden = m.fb.mode !== "value";
  $("#spanFig").innerHTML = spanFig(m);
  // 断面
  const def = findSec(m.secKey), p = secProps(def);
  $("#secBtn").innerHTML = def
    ? `${sectionFig(def)}<div><div class="nm">${esc(def.label)}</div><div class="sub">${esc(groupName(def.group))}${def.custom ? "（追加した断面）" : ""}<br>${p ? `Zx=${sci(p.Zx)}mm³ / Ix=${sci(p.Ix)}mm⁴` : ""}</div></div><span class="go">変える ›</span>`
    : `<div><div class="nm">断面を選んでください</div><div class="sub">${esc(m.secKey || "")}</div></div><span class="go">選ぶ ›</span>`;
  // 荷重
  const v = validate(m, findSec);
  const bad = new Set(v.err.map((e) => e.field.split(":")[1]));
  const wn = new Set(v.warn.map((e) => e.field.split(":")[1]));
  $("#loadList").innerHTML = m.loads.map((L) => `<button type="button" class="load ${bad.has(L.id) ? "bad" : wn.has(L.id) ? "warn" : ""}" data-load="${L.id}">
      <span class="ax ${L.axis}">${AXES[L.axis]}</span><span class="tx"><b>${esc(L.name || "（名前なし）")}</b><span>${loadText(L)}</span></span><span class="go">›</span></button>`).join("")
    || `<p class="hint">荷重がありません。「＋ 荷重を足す」から入れてください。</p>`;
  const hasW = m.loads.some((l) => l.axis === "w");
  $("#beamFigs").innerHTML = `<h3>強軸方向（たて）の荷重</h3>${beamFig(m, "s")}${hasW ? `<h3>弱軸方向（よこ）の荷重</h3>${beamFig(m, "w")}` : ""}`;
  upd3d();
}
const groupName = (g) => SECS.groups.find((x) => x.id === g)?.name ?? "";
function sci(v) {
  if (!Number.isFinite(v)) return "-";
  const e = Math.floor(Math.log10(Math.abs(v)));
  return e < 5 ? String(+v.toPrecision(3)) : `${(v / 10 ** e).toFixed(2)}×10<sup>${e}</sup>`;
}
function loadText(L) {
  if (L.kind === "uniform") return `等分布 q=${L.q}kN/m² × b=${L.b}m → <b>${n(L.q * L.b, 2)}kN/m</b>`;
  if (L.kind === "taper") return `台形 ${n(L.q * L.b, 2)}kN/m（${L.sl}〜${L.sl + L.wl}mm、変化 ${L.tl}mm）`;
  if (L.kind === "interval") return `${L.n}か所 × <b>${n(L.q * L.A, 2)}kN</b>（q=${L.q} × A=${L.A}m²）`;
  return `集中 <b>${L.P}kN</b>（x=${L.x}mm）`;
}

// ---------------------------------------------------------------- メッセージ・結果
function renderMsgs(v) {
  const list = [...v.err.map((e) => ["err", e.msg]), ...v.warn.map((e) => ["warn", e.msg])];
  const uniq = [...new Map(list.map((x) => [x.join("|"), x])).values()];
  $("#msgs").innerHTML = uniq.map(([k, t]) => `<div class="msg ${k}">${esc(t)}</div>`).join("");
}
function renderBar() {
  const r = lastRes;
  if (busy) $("#bar").innerHTML = `<span class="mute">計算中…</span>`;
  else if (!r) $("#bar").innerHTML = `<span class="mute">${lastErr ? "計算できませんでした" : "入力を確かめてください"}</span>`;
  else $("#bar").innerHTML = `<span>検定比 <b class="${r.ok ? "ok" : "ng"}">${n(r.ratio, 2)}</b> <b class="${r.ok ? "ok" : "ng"}">${r.ok ? "OK" : "NG"}</b></span><span class="dl">${["強軸", "弱軸"].map((t, i) => `<span>${t} ${r.delta[i] > 0 ? `δ=${n(r.delta[i], 2)}mm 1/${Math.round(r.lb / r.delta[i])}` : "-"}</span>`).join("")}</span>`;
}
function renderResult() {
  renderBar();
  const r = lastRes, m = cur();
  if (!r) {
    $("#res").innerHTML = lastErr ? `<div class="msg err">計算できませんでした：${esc(lastErr)}</div>` : busy ? `<p class="busy">計算中…</p>` : "";
    $("#exp").innerHTML = `<p class="mute">計算すると、ここに式と値が出ます。</p>`;
    return;
  }
  const pct = Math.min(100, (r.ratio / 1.25) * 100);
  const dl = (d) => (d > 0 ? `<b>${n(d, 2)}</b><span> mm（1/${n(r.lb / d, 0)}）</span>` : `<b>-</b>`);
  if (pickedCase >= r.cases.length) pickedCase = 0;
  const c = r.cases[pickedCase];
  const chartsOf = (c) => {
    const b = c.beam;
    const ax = c.name.endsWith("s") ? "s" : "w";
    const sub = { ...m, loads: m.loads.filter((l) => l.axis === ax && l.name.trim() === c.name.slice(0, -1).trim()) };
    return `<h3>このケースの荷重</h3>${beamFig(sub, ax)}`
      + chart(b.x, b.Q, { k: 1e-3, unit: "kN", color: "#2563eb", label: "せん断力 Q", digits: 2, L: r.lb })
      + chart(b.x, b.M, { k: 1e-6, unit: "kN·m", color: "#15803d", label: "曲げモーメント M", down: true, digits: 2, L: r.lb })
      + chart(b.x, b.D, { k: 1, unit: "mm", color: "#111827", label: "たわみ δ", down: true, digits: 2, L: r.lb, defl: true });
  };
  $("#res").innerHTML = `
    <div class="big ${r.ok ? "ok" : "ng"}"><div><div class="s">曲げの検定比</div><div class="v">${n(r.ratio, 3)}</div></div><div class="j">${r.ok ? "OK" : "NG"}</div>
      <div class="s" style="margin-left:auto;text-align:right">fb = ${n(r.fb, 1)}<br>fc = ${n(r.fc, 1)} N/mm²</div></div>
    <div class="gauge" title="1.0 の位置に線"><i style="width:${pct}%;background:${r.ok ? "var(--ok)" : "var(--ng)"}"></i></div>
    <div class="hint">${n(r.ratio, 3)} ${r.ok ? "≦" : "＞"} 1.0。バーの線が 1.0 の位置です。</div>
    <div class="tiles">
      <div class="tile"><small>強軸のたわみ</small>${dl(r.delta[0])}</div>
      <div class="tile"><small>弱軸のたわみ</small>${dl(r.delta[1])}</div>
      <div class="tile"><small>端部のせん断力（強軸）</small><b>${n(r.Qend[0], 2)}</b><span> kN</span></div>
      <div class="tile"><small>端部のせん断力（弱軸）</small><b>${n(r.Qend[1], 2)}</b><span> kN</span></div>
    </div>
    ${r.cases.length ? `<h3>荷重ケースごとの図（<button type="button" class="term" data-term="case">荷重ケース</button>）</h3>
    <div class="cases">${r.cases.map((x, i) => `<button type="button" data-case="${i}" class="${i === pickedCase ? "on" : ""}">${esc(x.name.slice(0, -1))}（${x.name.endsWith("s") ? "強軸" : "弱軸"}）</button>`).join("")}</div>
    <div class="hint">このケース：M = ${n(c.M / 1e6, 2)} kN·m、Q = ${n(c.Q / 1e3, 2)} kN、δ = ${n(c.d, 2)} mm、σb = ${n(c.sb, 1)} N/mm²</div>
    ${chartsOf(c)}` : `<p class="hint">荷重がないので図はありません。</p>`}`;
  $("#exp").innerHTML = explain(r, m);
}

// ---------------------------------------------------------------- 下から出るシート
let onSheetClose = null;
function openSheet(title, html, onClose) {
  $("#sheetTitle").textContent = title;
  $("#sheetBody").innerHTML = html;
  $("#sheet").hidden = false;
  $("#sheetBody").scrollTop = 0;
  onSheetClose = onClose || null;
}
function closeSheet() {
  $("#sheet").hidden = true;
  $("#sheetBody").innerHTML = "";
  const f = onSheetClose; onSheetClose = null;
  if (f) f();
}

// 荷重の編集
const NAME_CHIPS = ["固定荷重", "積載荷重", "風荷重", "積雪荷重", "設備荷重", "仕上げ荷重"];
function openLoad(id) {
  const m = cur(), L = m.loads.find((x) => x.id === id);
  if (!L) return;
  const draw = () => {
    const f = (k, label, unit, help = "") => `<label class="f">${label}${help}<span class="u"><input data-k="${k}" type="text" inputmode="decimal" value="${Number.isFinite(L[k]) ? numStr(L[k]) : ""}">${unit}</span></label><div class="err1" data-e="${k}"></div>`;
    let fields = "";
    if (L.kind === "uniform") fields = f("q", "面積あたりの荷重 q", "kN/m²") + f("b", `負担幅 b <button type="button" class="term" data-term="w">?</button>`, "m") + `<p class="hint">kN/m で分かっているときは、q にその値、b に 1 を入れます。</p>`;
    if (L.kind === "taper") fields = f("q", "面積あたりの荷重 q", "kN/m²") + f("b", "負担幅 b", "m") + f("sl", "始まる位置（左端から）", "mm") + f("wl", "荷重の長さ", "mm") + f("tl", "両端の変化する長さ", "mm");
    if (L.kind === "interval") fields = f("q", "面積あたりの荷重 q", "kN/m²") + f("A", "1か所あたりの負担面積 A", "m²") + f("n", "か所の数", "か所") + `<p class="hint">梁を（か所の数＋1）等分した位置に、P = q × A の集中荷重をかけます。小梁が等間隔に載る大梁などです。</p>`;
    if (L.kind === "point") fields = f("P", "荷重 P", "kN") + f("x", "位置（左端から）x", "mm") + `<p class="hint">上向きの荷重は、マイナスで入れます。</p>`;
    $("#sheetBody").innerHTML = `
      <label class="f">荷重の名前<input data-k="name" type="text" value="${esc(L.name)}" autocomplete="off"></label><div class="err1" data-e="name"></div>
      <div class="chips">${NAME_CHIPS.map((c) => `<button type="button" data-chip="${c}">${c}</button>`).join("")}</div>
      <p class="hint">同じ名前・同じ向きの荷重は、1つの${'<button type="button" class="term" data-term="case">荷重ケース</button>'}にまとめて計算します。名前に英字の s・w は使えません。</p>
      <div class="ftl">種類</div>
      <div class="pics" data-seg="kind">${Object.entries(KINDS).map(([k, t]) => `<button type="button" data-v="${k}" class="${L.kind === k ? "on" : ""}">${kindIcon(k)}<span>${t}</span></button>`).join("")}</div>
      <div class="ftl">向き <button type="button" class="term" data-term="axis">?</button></div>
      <div class="pics two" data-seg="axis"><button type="button" data-v="s" class="${L.axis === "s" ? "on" : ""}">${axisIcon("s")}<span>強軸（たて）</span></button><button type="button" data-v="w" class="${L.axis === "w" ? "on" : ""}">${axisIcon("w")}<span>弱軸（よこ）</span></button></div>
      <div class="ldfig" id="ldFig"></div>
      ${fields}
      ${L.kind === "uniform" || L.kind === "taper" ? `<div class="ldfig" id="ldTrib"></div>` : ""}
      <div class="calcd" id="ldCalc"></div>
      <div class="row"><button type="button" class="btn pri" data-act="ok">決める</button><button type="button" class="btn" data-act="dup">複製</button><button type="button" class="btn danger" data-act="del">この荷重を消す</button></div>`;
    refresh();
  };
  const refresh = () => {
    const v = validate(m, findSec);
    const errs = Object.fromEntries(v.err.filter((e) => e.field.startsWith(`load:${L.id}:`)).map((e) => [e.field.split(":")[2], e.msg]));
    const warns = Object.fromEntries(v.warn.filter((e) => e.field.startsWith(`load:${L.id}:`)).map((e) => [e.field.split(":")[2], e.msg]));
    $("#sheetBody").querySelectorAll("[data-e]").forEach((d) => { const k = d.dataset.e; d.textContent = errs[k] || warns[k] || ""; d.className = errs[k] ? "err1" : "warn1"; });
    const c = $("#ldCalc");
    if (c) c.innerHTML = loadText(L);
    // 入力に合わせて図を描き直す
    const fg = $("#ldFig");
    if (fg) fg.innerHTML = `<div class="ldax">${L.axis === "w" ? "弱軸（よこ）方向：梁を横から押す荷重を、上から見た図" : "強軸（たて）方向：梁を上から押す荷重を、横から見た図"}</div>` + loadFig(L, m.L);
    const tb = $("#ldTrib");
    if (tb) tb.innerHTML = tribFig(L);
    renderLive();
    schedule();
  };
  openSheet("荷重", "", () => { renderLive(); schedule(); });
  draw();
  const body = $("#sheetBody");
  body.oninput = (e) => {
    const k = e.target.dataset.k;
    if (!k) return;
    if (k === "name") L.name = e.target.value;
    else { let v = NaN; try { v = evaluate(e.target.value); } catch { v = NaN; } L[k] = v; e.target.classList.toggle("bad", !Number.isFinite(v)); }
    refresh();
  };
  body.onclick = (e) => {
    // 集中荷重：図の梁の上をタップすると、その位置（100mm 単位）を x に入れる
    const svg = e.target.closest("svg.loadfig");
    if (svg && L.kind === "point") {
      const r = svg.getBoundingClientRect(), W = Number(svg.dataset.w);
      const sx = ((e.clientX - r.left) / r.width) * W;
      const t = (sx - Number(svg.dataset.x0)) / (Number(svg.dataset.x1) - Number(svg.dataset.x0));
      const x = Math.round(Math.max(0, Math.min(1, t)) * Number(svg.dataset.l) / 100) * 100;
      if (x > 0) { L.x = x; const inp = body.querySelector('[data-k="x"]'); if (inp) { inp.value = String(x); inp.classList.remove("bad"); } refresh(); }
      return;
    }
    const chip = e.target.closest("[data-chip]");
    if (chip) { L.name = chip.dataset.chip; body.querySelector('[data-k="name"]').value = L.name; refresh(); return; }
    const sb = e.target.closest("[data-seg] button[data-v]");
    if (sb) {
      L[sb.closest("[data-seg]").dataset.seg] = sb.dataset.v;
      // 種類を変えたとき、その種類の入力欄に値がなければ初期値を入れる（読み込んだ荷重には一部の値しかないため）
      const d = newLoad(L.kind);
      for (const k of ["q", "b", "A", "n", "P", "x", "sl", "tl", "wl"]) if (L[k] === undefined) L[k] = d[k];
      draw(); return;
    }
    const a = e.target.closest("[data-act]");
    if (!a) return;
    if (a.dataset.act === "ok") closeSheet();
    if (a.dataset.act === "del") { m.loads = m.loads.filter((x) => x !== L); closeSheet(); }
    if (a.dataset.act === "dup") { const c = { ...L, id: newId() }; m.loads.splice(m.loads.indexOf(L) + 1, 0, c); closeSheet(); openLoad(c.id); }
  };
}

// 断面を選ぶ
let secTab = null, secQ = "";
function openSecPicker() {
  const m = cur();
  const def = findSec(m.secKey);
  secTab = secTab || def?.group || "h";
  const draw = () => {
    const all = allSecs();
    const q = secQ.trim().toLowerCase();
    const list = all.filter((s) => (q ? (s.label + " " + s.key).toLowerCase().includes(q) : s.group === secTab));
    $("#sheetBody").innerHTML = `
      <div class="tabs">${SECS.groups.map((g) => `<button type="button" data-tab="${g.id}" class="${!q && g.id === secTab ? "on" : ""}">${g.name}</button>`).join("")}</div>
      <input class="search" type="search" placeholder="名前で探す（例：300x150、stkr-100）" value="${esc(secQ)}">
      ${def ? secDetail(def) : ""}
      <div class="slist">${list.map((s) => { const p = secProps(s); return `<button type="button" data-key="${esc(s.key)}" class="${s.key === def?.key ? "on" : ""}">${sectionFig(s)}<span class="nm">${esc(s.label)}${s.custom ? " <small>（追加）</small>" : ""}</span><span class="sub">${p ? `A=${n(p.A / 100, 2)}cm²<br>Zx=${n(p.Zx / 1000, 1)}cm³` : ""}</span></button>`; }).join("") || `<p class="hint">見つかりません。</p>`}</div>
      <div class="row"><button type="button" class="btn" data-act="add">＋ 一覧にない断面を追加する</button></div>`;
  };
  openSheet("断面を選ぶ", "");
  draw();
  const body = $("#sheetBody");
  body.oninput = (e) => { if (e.target.classList.contains("search")) { secQ = e.target.value; const pos = e.target.selectionStart; draw(); const s = body.querySelector(".search"); s.focus(); s.setSelectionRange(pos, pos); } };
  body.onclick = (e) => {
    const t = e.target.closest("[data-tab]");
    if (t) { secTab = t.dataset.tab; secQ = ""; draw(); return; }
    const k = e.target.closest("[data-key]");
    if (k) { m.secKey = k.dataset.key; secTab = findSec(m.secKey)?.group || secTab; closeSheet(); onChange(); return; }
    const a = e.target.closest("[data-act]");
    if (a?.dataset.act === "add") openAddSection();
  };
}
function secDetail(def) {
  const p = secProps(def);
  if (!p) return "";
  return `<div class="secdetail">${sectionFig(def, { big: true })}<table class="kv">
    <tr><th>選んでいる断面</th><td><b>${esc(def.label)}</b></td></tr>
    <tr><th>断面積 A</th><td>${n(p.A / 100, 2)} cm²</td></tr>
    <tr><th>Ix（強軸）</th><td>${n(p.Ix / 1e4, 0)} cm⁴</td></tr>
    <tr><th>Zx（強軸）</th><td>${n(p.Zx / 1e3, 1)} cm³</td></tr>
    <tr><th>Iy（弱軸）</th><td>${n(p.Iy / 1e4, 1)} cm⁴</td></tr>
    <tr><th>Zy（弱軸）</th><td>${n(p.Zy / 1e3, 1)} cm³</td></tr>
    <tr><th>i（断面二次半径）</th><td>${n(p.iy / 10, 2)} cm</td></tr></table></div>`;
}

// 一覧にない断面を追加する
function openAddSection(edit) {
  const c = edit ? { ...edit } : { key: "", kind: "h", H: 300, B: 150, tw: 6.5, tf: 9, r: 13, name: "", group: "box", fbdeg: 1, A: 0, Ix: 0, Iy: 0, Zx: 0, Zy: 0, ib: 0 };
  const draw = () => {
    const f = (k, label, unit) => `<label class="f">${label}<span class="u"><input data-k="${k}" type="text" inputmode="decimal" value="${Number.isFinite(c[k]) ? numStr(c[k]) : ""}">${unit}</span></label>`;
    $("#sheetBody").innerHTML = `
      <div class="f">入れ方<div class="seg" data-seg="kind"><button type="button" data-v="h" class="${c.kind === "h" ? "on" : ""}">H形鋼（寸法から）</button><button type="button" data-v="manual" class="${c.kind === "manual" ? "on" : ""}">性能を入れる</button></div></div>
      ${c.kind === "h" ? `<p class="hint">寸法から断面性能を計算します（一覧の H形鋼と同じ式）。</p>${f("H", "せい H", "mm")}${f("B", "幅 B", "mm")}${f("tw", "ウェブ厚 tw", "mm")}${f("tf", "フランジ厚 tf", "mm")}${f("r", "フィレット r", "mm")}`
        : `<p class="hint">カタログ（JIS の表など）の値を cm 単位で入れます。</p>
          <label class="f">名前<input data-k="name" type="text" value="${esc(c.name)}" placeholder="例：□-100x100x4.5"></label>
          <div class="f">形<div class="seg" data-seg="group">${SECS.groups.filter((g) => g.id !== "h").map((g) => `<button type="button" data-v="${g.id}" class="${c.group === g.id ? "on" : ""}">${g.name.replace(/（.*）/, "")}</button>`).join("")}</div></div>
          ${f("A", "断面積 A", "cm²")}${f("Ix", "Ix（強軸）", "cm⁴")}${f("Iy", "Iy（弱軸）", "cm⁴")}${f("Zx", "Zx（強軸）", "cm³")}${f("Zy", "Zy（弱軸）", "cm³")}${f("ib", "断面二次半径 i", "cm")}${f("fbdeg", "fb の係数 fbdeg", "")}
          <p class="hint">fbdeg は、横座屈を考えるときに fb = fbdeg × ft とする係数です（ひな形の断面はすべて 1）。</p>`}
      <div class="err1" id="addErr"></div>
      <div class="row"><button type="button" class="btn pri" data-act="save">追加して選ぶ</button><button type="button" class="btn" data-act="back">戻る</button></div>`;
  };
  openSheet("断面を追加する", "");
  draw();
  const body = $("#sheetBody");
  body.oninput = (e) => {
    const k = e.target.dataset.k;
    if (!k) return;
    if (k === "name") c.name = e.target.value;
    else { let v = NaN; try { v = evaluate(e.target.value); } catch { v = NaN; } c[k] = v; e.target.classList.toggle("bad", !Number.isFinite(v)); }
  };
  body.onclick = (e) => {
    const sb = e.target.closest("[data-seg] button[data-v]");
    if (sb) { c[sb.closest("[data-seg]").dataset.seg] = sb.dataset.v; draw(); return; }
    const a = e.target.closest("[data-act]");
    if (!a) return;
    if (a.dataset.act === "back") { openSecPicker(); return; }
    const need = c.kind === "h" ? ["H", "B", "tw", "tf", "r"] : ["A", "Ix", "Iy", "Zx", "Zy", "ib", "fbdeg"];
    const bad = need.filter((k) => !Number.isFinite(c[k]) || c[k] < 0 || (k !== "r" && c[k] === 0));
    if (c.kind === "manual" && !c.name.trim()) bad.push("名前");
    if (bad.length) { $("#addErr").textContent = "入っていないか、0 以下の値があります：" + bad.join("・"); return; }
    if (c.kind === "h" && (c.tf * 2 >= c.H || c.tw >= c.B)) { $("#addErr").textContent = "寸法の組み合わせが H形鋼になっていません"; return; }
    c.key = "u" + newId().slice(1);
    const rec = c.kind === "h" ? { key: c.key, kind: "h", H: c.H, B: c.B, tw: c.tw, tf: c.tf, r: c.r }
      : { key: c.key, kind: "manual", name: c.name.trim(), group: c.group, fbdeg: c.fbdeg, A: c.A, Ix: c.Ix, Iy: c.Iy, Zx: c.Zx, Zy: c.Zy, ib: c.ib };
    state.customSecs.push(rec);
    cur().secKey = rec.key;
    closeSheet();
    onChange();
  };
}

// 部材の一覧（切り替え・追加・複製・削除）
function openMembers() {
  const draw = () => {
    $("#sheetBody").innerHTML = `<div class="mlist">${state.members.map((m, i) => `<button type="button" data-i="${i}" class="${i === state.cur ? "on" : ""}">${esc(m.name || "（名前なし）")}<br><small>${esc(findSec(m.secKey)?.label || m.secKey)}　L=${m.L}mm　荷重 ${m.loads.length}</small></button>`).join("")}</div>
      <div class="row"><button type="button" class="btn pri" data-act="new">＋ 新しい部材</button><button type="button" class="btn" data-act="dup">いまの部材を複製</button><button type="button" class="btn danger" data-act="del">いまの部材を消す</button></div>`;
  };
  openSheet("部材", "");
  draw();
  $("#sheetBody").onclick = (e) => {
    const b = e.target.closest("[data-i]");
    if (b) { state.cur = Number(b.dataset.i); pickedCase = 0; closeSheet(); syncForm(); schedule(); return; }
    const a = e.target.closest("[data-act]");
    if (!a) return;
    if (a.dataset.act === "new") { const m = sampleMember(); m.name = `部材${state.members.length + 1}`; state.members.push(m); state.cur = state.members.length - 1; }
    if (a.dataset.act === "dup") { const m = JSON.parse(JSON.stringify(cur())); m.id = newId(); m.name += "（複製）"; m.loads.forEach((l) => (l.id = newId())); state.members.splice(state.cur + 1, 0, m); state.cur++; }
    if (a.dataset.act === "del") {
      if (!confirm(`「${cur().name}」を消します。よろしいですか？`)) return;
      state.members.splice(state.cur, 1);
      if (!state.members.length) state.members.push(sampleMember());
      state.cur = Math.min(state.cur, state.members.length - 1);
    }
    pickedCase = 0;
    closeSheet(); syncForm(); schedule();
  };
}

// メニュー
function openMenu() {
  openSheet("メニュー", `<div class="menu">
    <button type="button" data-act="exp1">XML に書き出す（いまの部材）<small>SteelMemberWebApp でそのまま開けます</small></button>
    <button type="button" data-act="expA">XML に書き出す（すべての部材：${state.members.length}件）</button>
    <button type="button" data-act="imp">XML を読み込む<small>SteelMemberController 形式。読み込んだ部材は一覧の後ろに足します</small></button>
    <button type="button" data-act="gl">用語集</button>
    <button type="button" data-act="about">このアプリについて</button>
    <button type="button" data-act="disc">ご利用にあたって（免責）</button>
    <button type="button" data-act="reset">すべての入力を消す</button></div>`);
  $("#sheetBody").onclick = (e) => {
    const a = e.target.closest("[data-act]")?.dataset.act;
    if (!a) return;
    if (a === "exp1") exportXml([cur()], cur().name);
    if (a === "disc") openDisclaimer(false);
    if (a === "expA") exportXml(state.members, "鉄骨部材の計算");
    if (a === "imp") { closeSheet(); $("#fileIn").value = ""; $("#fileIn").click(); }
    if (a === "gl") openGlossary();
    if (a === "about") openAbout();
    if (a === "reset") {
      if (!confirm("部材・追加した断面をすべて消して、最初の状態に戻します。よろしいですか？")) return;
      state = { members: [sampleMember()], cur: 0, customSecs: [] };
      closeSheet(); syncForm(); schedule();
    }
  };
}
async function exportXml(members, name) {
  const bad = members.filter((m) => !validate(m, findSec).ok);
  if (bad.length && !confirm(`入力に誤りのある部材があります（${bad.map((m) => m.name).join("、")}）。このまま書き出しますか？`)) return;
  const used = new Set(members.map((m) => String(m.secKey).toLowerCase()));
  const xml = toXml(members, state.customSecs.filter((c) => used.has(c.key.toLowerCase())), TEMPLATE);
  const fname = (String(name).replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 60) || "鉄骨部材の計算") + ".xml";
  const file = new File([xml], fname, { type: "application/xml" });
  if (navigator.canShare && navigator.canShare({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
    try { await navigator.share({ files: [file], title: fname }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = fname;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function importFile(e) {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const src = await f.text();
    const known = (k) => { const d = SECS.sections.find((s) => s.key.toLowerCase() === k.toLowerCase()); return d ? { ...d } : null; };
    const r = fromXml(src, known);
    if (!r.members.length) throw new Error("計算する部材（<calc>）がありません");
    state.customSecs.push(...r.customSecs);
    const first = state.members.length;
    state.members.push(...r.members);
    state.cur = first;
    pickedCase = 0;
    syncForm(); schedule();
    openSheet("読み込みました", `<p>${r.members.length} 件の部材を読み込みました（部材の一覧の後ろに足しています）。</p>
      ${r.notes.length ? `<ul class="ll">${r.notes.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
      <p class="note">荷重の大きさは「q × b」などの形に直して読み込んでいます。ガセットの設定は読み込みません。</p>
      <div class="row"><button type="button" class="btn pri" data-act="close">閉じる</button></div>`);
    $("#sheetBody").onclick = (ev) => { if (ev.target.closest("[data-act]")) closeSheet(); };
  } catch (err) {
    openSheet("読み込めませんでした", `<div class="msg err">${esc(err.message || err)}</div>`);
  }
}

function openGlossary(id) {
  openSheet("用語集", `<dl class="gl">${TERMS.map((t) => `<dt id="g-${t.id}" class="${t.id === id ? "hl" : ""}">${t.t}</dt><dd>${t.d}${t.fig || ""}</dd>`).join("")}</dl>`);
  if (id) requestAnimationFrame(() => $("#g-" + id)?.scrollIntoView({ block: "start" }));
}
function openAbout() {
  openSheet("このアプリについて", `
    <p>鉄骨の梁や間柱などを<b>両端ピンの単純梁</b>として、曲げの検定比・たわみ・端部のせん断力を求めます。式と代入した値を順に見られるので、計算の流れを学べます。</p>
    <p>計算は、鉄骨部材の計算プログラム（SteelMemberController）と同じ式・同じ順番で行います。同じ入力で多数の結果を突き合わせ、一致を確かめています。</p>
    <p>入力はこの端末の中だけに保存され、どこにも送りません。通信のない場所でも使えます。</p>
    <p class="note">ガセットプレート・ボルトなど接合部の検討はしません。必要なときは XML に書き出して、SteelMemberWebApp などで計算してください。</p>
    ${DISCLAIMER}`);
}
// 免責の注意書き（2026-12-18 ユーザー指示）。最初に開いたときに1回出し、メニューと画面の一番下からも見られる
const DISCLAIMER = `<div class="disc">
  <p>このアプリは、鉄骨の単純梁の計算を<b>学ぶための学習用</b>のツールです。</p>
  <ul>
    <li>計算結果の正しさ・完全さは保証しません。</li>
    <li>実際の設計・施工・確認申請などに使う場合は、利用者自身の責任で、設計者が内容を確かめてください。</li>
    <li>このアプリを使ったこと、または使えなかったことによって生じたいかなる損害についても、作成者は責任を負いません。</li>
    <li>内容は予告なく変更・公開を停止することがあります。</li>
  </ul></div>`;
const DISC_KEY = "steelcalc-beginner-disclaimer";
function openDisclaimer(first) {
  openSheet("ご利用にあたって", DISCLAIMER + (first ? `<button type="button" class="stepgo discok" id="discOk">内容を確認して使う</button>` : ""));
  if (first) $("#discOk").onclick = () => { try { localStorage.setItem(DISC_KEY, "1"); } catch {} closeSheet(); };
}

// ---------------------------------------------------------------- 起動
async function start() {
  const [s, t] = await Promise.all([fetch("data/sections.json").then((r) => r.json()), fetch("data/template.xml").then((r) => r.text())]);
  SECS = s; TEMPLATE = t;
  state = load();
  if (!(state.cur >= 0 && state.cur < state.members.length)) state.cur = 0;
  try { viewer = createViewer($("#v3d")); } catch (e) { $("#v3d").innerHTML = `<p class="v3err">3D 図を表示できませんでした（${esc(e.message || e)}）</p>`; }
  initForm();
  syncForm();
  schedule();
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    // 新しい版に入れ替わったら、1回だけ読み直す（古い画面と新しいファイルが混ざらないように）
    const had = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (had && !reloaded) { reloaded = true; location.reload(); } });
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
  }
}
start().catch((e) => { document.body.insertAdjacentHTML("afterbegin", `<div class="msg err">起動できませんでした：${esc(e.message || e)}</div>`); });
