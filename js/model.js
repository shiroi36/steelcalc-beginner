// アプリの入力（部材・荷重・追加した断面）⇔ SteelMemberController 形式の XML
//
// 計算はいつも「書き出す XML」を作り、それを計算エンジンに読ませて行う。
// こうすると、画面の結果と、書き出した XML を SteelMemberWebApp で開いた結果が同じになる。
import { parseXml, kids, kid, text, attr } from "./engine/xml.js";
import { evaluate } from "./engine/expr.js";
import { sectionFromTag } from "./engine/fromxml.js";

export const KINDS = {
  uniform: "等分布荷重",
  point: "集中荷重",
  interval: "等間隔の集中荷重",
  taper: "台形の分布荷重",
};
export const AXES = { s: "強軸", w: "弱軸" };

let seq = Date.now() % 100000;
export const newId = () => "i" + (++seq).toString(36);

// 新しい部材（初めて開いたときの例）
export function sampleMember() {
  return {
    id: newId(), name: "小梁の例", L: 6000, secKey: "n30", steel: "ss400", term: "sustained",
    fb: { on: true, mode: "value", lb: 2000 }, N: 0,
    loads: [
      { id: newId(), name: "固定荷重", kind: "uniform", axis: "s", q: 3.0, b: 2.5 },
      { id: newId(), name: "積載荷重", kind: "uniform", axis: "s", q: 1.8, b: 2.5 },
    ],
  };
}
export function newLoad(kind = "uniform") {
  return { id: newId(), name: "固定荷重", kind, axis: "s", q: 1.0, b: 1.0, A: 1.0, n: 1, P: 10, x: 1000, sl: 0, tl: 0, wl: 1000 };
}

// ---------------------------------------------------------------- 入力のチェック
export const BAD_NAME = /[sSwW]/;
const fin = (v) => typeof v === "number" && Number.isFinite(v);

export function validate(m, findSection) {
  const err = [], warn = [];
  const e = (field, msg) => err.push({ field, msg });
  const w = (field, msg) => warn.push({ field, msg });
  if (!String(m.name).trim()) e("name", "部材名を入れてください");
  if (!fin(m.L) || m.L <= 0) e("L", "スパン L は 0 より大きい数にしてください");
  if (!findSection(m.secKey)) e("sec", "断面を選んでください");
  if (m.fb.on && m.fb.mode === "value" && (!fin(m.fb.lb) || m.fb.lb <= 0)) e("lb", "横補剛の間隔は 0 より大きい数にしてください");
  if (!fin(m.N)) e("N", "軸力は数で入れてください（なければ 0）");
  if (!m.loads.length) w("loads", "荷重がありません");
  for (const L of m.loads) {
    const f = (k) => `load:${L.id}:${k}`;
    if (!String(L.name).trim()) e(f("name"), "荷重の名前を入れてください");
    else if (BAD_NAME.test(L.name)) e(f("name"), "荷重の名前に英字の s・S・w・W は使えません（強軸・弱軸の区別に使う文字のため）");
    const need = { uniform: ["q", "b"], point: ["P", "x"], interval: ["q", "A", "n"], taper: ["q", "b", "sl", "tl", "wl"] }[L.kind];
    for (const k of need) if (!fin(L[k])) e(f(k), "数を入れてください");
    if (L.kind === "interval" && fin(L.n) && (L.n < 1 || L.n % 1)) e(f("n"), "本数は 1 以上の整数にしてください");
    if (L.kind === "taper" && fin(L.tl) && fin(L.wl) && L.tl > L.wl / 2) e(f("tl"), "変化する長さは、荷重の長さの半分以下にしてください");
    if (L.kind === "taper" && fin(L.wl) && L.wl <= 0) e(f("wl"), "荷重の長さは 0 より大きくしてください");
    if (L.kind === "point" && fin(L.x) && fin(m.L) && (L.x <= 0 || L.x > m.L))
      w(f("x"), "梁の上にない集中荷重は計算に入りません（位置は 0 より大きく、L 以下）");
  }
  return { err, warn, ok: !err.length };
}

// ---------------------------------------------------------------- XML を作る
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// 数を XML に書く（最短の10進表記。指数表記にはしない）
export function numStr(x) {
  let s = String(x);
  if (/e/i.test(s)) s = x.toFixed(20).replace(/\.?0+$/, "");
  return s;
}

function sectionXml(c) {
  if (c.kind === "h") return `<section size="h-${[c.H, c.B, c.tw, c.tf, c.r].map(numStr).join("x")}">${esc(c.key)}</section>`;
  // 断面性能はカタログと同じ cm 単位で持ち、ひな形と同じく ×100 などの式で書く
  return `<section size="manual" name="${esc(c.name)}" fbdeg="${numStr(c.fbdeg)}" A="${numStr(c.A)}*100" Ix="${numStr(c.Ix)}*10000" Iy="${numStr(c.Iy)}*10000" Zx="${numStr(c.Zx)}*1000" Zy="${numStr(c.Zy)}*1000" ib="${numStr(c.ib)}*10">${esc(c.key)}</section>`;
}

// members を、ひな形（template.xml の文字）をもとにした1つの XML にする
export function toXml(members, customSecs, template) {
  // 荷重の名前ごとに <load value="1"> を1つ作る。大きさは各荷重タグの w や p に「q*b」の形で書く。
  // （計算エンジンは同じ名前の <load> が2つあると片方しか使わないため、名前ごとに1つにまとめる）
  const names = [];
  for (const m of members) for (const L of m.loads) if (!names.includes(L.name.trim())) names.push(L.name.trim());
  const keyOf = (n) => "ld" + (names.indexOf(n.trim()) + 1);
  const calcs = members.map((m) => {
    const fb = m.fb.on ? (m.fb.mode === "value" ? `true-lb-${numStr(m.fb.lb)}` : "true") : "false";
    const tags = m.loads.map((L) => {
      const s = L.axis === "s" ? "true" : "false";
      const k = keyOf(L.name);
      if (L.kind === "uniform") return `<uniform   isstrong="${s}" w="${numStr(L.q)}*${numStr(L.b)}">${k}</uniform>`;
      if (L.kind === "interval") return `<interval  isstrong="${s}" w="${numStr(L.q)}*${numStr(L.A)}" bnum="${numStr(L.n)}">${k}</interval>`;
      if (L.kind === "taper") return `<taper     isstrong="${s}" sl="${numStr(L.sl)}" tl="${numStr(L.tl)}" wl="${numStr(L.wl)}" w="${numStr(L.q)}*${numStr(L.b)}">${k}</taper>`;
      return `<pointload isstrong="${s}" pl="${numStr(L.x)}" p="${numStr(L.P)}*1000">${k}</pointload>`;
    });
    return `        <calc>
            <beam sec="${esc(m.secKey)}" l="${numStr(m.L)}" mat="${m.steel}for${m.term}">${esc(m.name)}</beam>
            <isfbdegration>${fb}</isfbdegration>
            <axialforce>${m.N ? numStr(m.N) + "*1000" : "0"}</axialforce>
            ${tags.join("\n            ")}
            <!-- ガセットはひな形の値のまま（初学者向けアプリでは検討していません） -->
            <gusset gsec="none" gmat="ss400forshort" glg="2700">h250t12f10tm20</gusset>
        </calc>`;
  }).join("\n\n");
  const loads = names.map((n, i) => `        <load value="1" name="${esc(n)}">ld${i + 1}</load>`).join("\n");
  let x = template
    .replace(/<calcs>[\s\S]*?<\/calcs>/, () => `<calcs>\n        <!-- 初学者向け 鉄骨部材の計算アプリ（SteelCalcForBeginner）で作成 -->\n${calcs}\n    </calcs>`)
    .replace(/<loads>[\s\S]*?<\/loads>/, () => `<loads>\n        <!-- 荷重の大きさは、各荷重タグの w・p に書いています（value は 1） -->\n${loads}\n    </loads>`);
  if (customSecs.length) {
    const add = customSecs.map((c) => "        " + sectionXml(c)).join("\n");
    x = x.replace(/<\/sections>/, () => `        <!-- 初学者向けアプリで追加した断面 -->\n${add}\n    </sections>`);
  }
  return x;
}

// ---------------------------------------------------------------- XML を読む
// 戻り値 { members, customSecs（新しく追加が必要な断面）, notes（読み込みで気づいたこと） }
export function fromXml(src, known) {
  // known(key) → 一覧にある断面の定義 { size } か { name, fbdeg, A, … }（なければ null）
  const root = parseXml(src);
  const loads = kids(kid(root, "loads"), "load");
  const sections = kids(kid(root, "sections"), "section");
  const materials = kids(kid(root, "materials"), "material");
  const search = (els, k) => els.find((e) => text(e).toLowerCase().trim() === String(k).toLowerCase().trim()) ?? null;
  const notes = [], customSecs = [], members = [];
  const secMap = new Map();
  const sameDef = (el, d) => (attr(el, "size") === "manual"
    ? ["name", "fbdeg", "A", "Ix", "Iy", "Zx", "Zy", "ib"].every((a) => attr(el, a) === d[a])
    : attr(el, "size") === d.size);
  const usedNames = new Map();
  for (const l of loads) { const n = attr(l, "name").trim(); usedNames.set(n, (usedNames.get(n) || 0) + 1); }
  for (const [n, c] of usedNames) if (c > 1) notes.push(`荷重の名前「${n}」が <loads> に ${c} 個あります。元のアプリでは1つ分しか計算されませんが、このアプリでは足し合わせます。`);

  kids(kid(root, "calcs"), "calc").forEach((calc, ci) => {
    const where = `${ci + 1}件目`;
    const beam = kid(calc, "beam");
    if (!beam) { notes.push(`${where}：<beam> がないので読み飛ばしました`); return; }
    const name = text(beam).trim() || `部材${ci + 1}`;
    // 断面
    const sk = attr(beam, "sec").trim();
    let secKey = sk;
    const el = search(sections, sk);
    if (!el) notes.push(`${name}：断面 ${sk} が XML にないので、断面を選び直してください`);
    else if (!secMap.has(sk.toLowerCase())) {
      const d = known(sk);
      if (d && sameDef(el, d)) secMap.set(sk.toLowerCase(), d.key);
      else {
        sectionFromTag(el); // 読めるか確かめる（読めなければエラー）
        const key = "u" + newId().slice(1);
        const c = attr(el, "size") === "manual"
          ? { key, kind: "manual", name: attr(el, "name"), ...Object.fromEntries(["fbdeg", "A", "Ix", "Iy", "Zx", "Zy", "ib"].map((a) => [a, toCm(a, evaluate(attr(el, a)))])) }
          : (() => { const dm = attr(el, "size").replace("h-", "").toLowerCase().split("x").map(Number); return { key, kind: "h", H: dm[0], B: dm[1], tw: dm[2], tf: dm[3], r: dm[4] ?? 0 }; })();
        customSecs.push(c);
        secMap.set(sk.toLowerCase(), key);
        notes.push(`断面 ${sk} を「追加した断面」に入れました`);
      }
    }
    if (secMap.has(sk.toLowerCase())) secKey = secMap.get(sk.toLowerCase());
    // 材料
    const mt = search(materials, attr(beam, "mat"));
    const mtext = mt ? text(mt).trim() : "";
    const steel = mtext.includes("sm490") ? "sm490" : "ss400";
    const term = mtext.includes("forshort") ? "short" : "sustained";
    if (!/ss400|sm490/.test(mtext) || !/forshort|forsustained/.test(mtext)) notes.push(`${name}：材料 ${attr(beam, "mat")} が読めないので SS400・長期にしました`);
    // 横座屈
    const fbt = text(kid(calc, "isfbdegration") ?? "").trim();
    const fp = fbt.split("-lb-");
    const fb = { on: fp[0].toLowerCase() === "true", mode: fp[1] ? "value" : "L", lb: fp[1] ? Number(fp[1]) : 0 };
    const L = evaluate(attr(beam, "l"));
    if (fb.mode === "L") fb.lb = L;
    const ax = kid(calc, "axialforce");
    const N = ax ? evaluate(text(ax).trim()) / 1000 : 0;
    // 荷重（大きさ＝<load> の value × タグの w や p）
    const ls = [];
    const master = (e) => {
      const m = search(loads, text(e));
      if (!m) { notes.push(`${name}：荷重 ${text(e).trim()} が <loads> にないので読み飛ばしました（元のアプリでも計算に入りません）`); return null; }
      return { name: attr(m, "name").trim(), v: evaluate(attr(m, "value")) };
    };
    const axis = (e) => (attr(e, "isstrong").trim().toLowerCase() === "true" ? "s" : "w");
    const ev = (e, a) => evaluate(attr(e, a));
    for (const e of kids(calc, "uniform")) { const mm = master(e); if (mm) ls.push({ ...newLoad("uniform"), name: mm.name, axis: axis(e), q: mm.v, b: ev(e, "w") }); }
    for (const e of kids(calc, "interval")) { const mm = master(e); if (mm) ls.push({ ...newLoad("interval"), name: mm.name, axis: axis(e), q: mm.v, A: ev(e, "w"), n: Math.trunc(ev(e, "bnum")) }); }
    for (const e of kids(calc, "taper")) { const mm = master(e); if (mm) ls.push({ ...newLoad("taper"), name: mm.name, axis: axis(e), q: mm.v, b: ev(e, "w"), sl: ev(e, "sl"), tl: ev(e, "tl"), wl: ev(e, "wl") }); }
    for (const e of kids(calc, "pointload")) { const mm = master(e); if (mm) ls.push({ ...newLoad("point"), name: mm.name, axis: axis(e), P: mm.v * ev(e, "p") / 1000, x: ev(e, "pl") }); }
    if (ls.some((l) => BAD_NAME.test(l.name))) notes.push(`${name}：荷重の名前に英字の s・w が入っています。名前を直すまで計算しません`);
    members.push({ id: newId(), name, L, secKey, steel, term, fb, N, loads: ls });
  });
  return { members, customSecs, notes };
}
// 断面性能を mm 単位から cm 単位へ（ひな形と同じ「×100」などの書き方に戻すため）
function toCm(a, v) {
  const f = { A: 100, Ix: 10000, Iy: 10000, Zx: 1000, Zy: 1000, ib: 10 }[a];
  return f ? v / f : v;
}
