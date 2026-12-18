// 鉄骨部材の計算（SteelMemberController の calc 1件分。ガセット・ボルトの検討は除く）。
//
// 計算エンジン（DESIGN5 / structuraldesign、Java）の式と計算の順番を、そのまま JavaScript に写したもの。
// 元のソースは読んだだけで、変更していない。対応するクラスとメソッドを各関数の前に書いておく。
// 2026-12-18 ユーザー許可（梁の解析プログラム/CLAUDE.md の例外 (c)）。既存 jar との照合は check/ で行う。
//
// 単位（エンジンと同じ）：長さ mm、力 N、モーメント N・mm、応力度 N/mm²、分布荷重 N/mm(=kN/m)
import { sig, round, df, sf, javaDouble } from "./javafmt.js";

const NUM = 1001; // BothEndSupportedBeam(e0, e1, lb) の分割点数

// ---------------------------------------------------------------- 材料（AS_Steel）
export const STEELS = {
  ss400: { name: "SS400", F: 235, Fu: 400, E: 205000, G: 79000 },
  sm490: { name: "SM490", F: 325, Fu: 490, E: 205000, G: 79000 },
};
// AS_Steel.getTensileStressForSustained：ft = F/1.5（有効数字3桁）
export const ftOf = (st) => round(st.F / 1.5, 3);

// AS_Steel.getSimplifiedBendingStressForSustained(lk, s, C)：長期の許容曲げ応力度（略算式）
// 解説で途中の値を見せるため、途中の値もまとめて返す（計算の式と順番は元のまま）
export function fbSimplifiedDetail(st, lk, sec, C) {
  const iy = sec.ib;
  const lmd = Math.sqrt(Math.pow(Math.PI, 2) * st.E / 0.6 / st.F);
  const ft = ftOf(st);
  const h = sec.H;
  const Af = sec.Af;
  const fb1 = (1.0 - 0.4 * Math.pow(lk / iy, 2) / (C * lmd * lmd)) * ft;
  const fb2 = 89000 / (lk * h / Af);
  let fb = fb1 <= fb2 ? fb2 : fb1;
  const capped = fb >= ft;
  if (capped) fb = ft;
  return { lk, iy, lmd, ft, h, Af, C, fb1, fb2, capped, fb: sig(fb, 4) };
}
export const fbSimplified = (st, lk, sec, C) => fbSimplifiedDetail(st, lk, sec, C).fb;

// AS_Steel.getCompressiveStressForSustained(lambda)：長期の許容圧縮応力度
export function fcSustainedDetail(st, lambda) {
  const F = st.F;
  const D = 1500 / Math.sqrt(F / 1.5);
  let fc, a, b;
  const short = lambda <= D;
  if (short) {
    a = 1 - 0.4 * Math.pow(lambda / D, 2);
    b = 1.5 + (2.0 / 3.0) * Math.pow(lambda / D, 2);
    fc = a / b * F;
  } else {
    a = 18;
    b = 65 * Math.pow(lambda / D, 2);
    fc = a / b * F;
  }
  return { lambda, D, F, a, b, short, fc: sig(fc, 4) };
}
export const fcSustained = (st, lambda) => fcSustainedDetail(st, lambda).fc;

// ---------------------------------------------------------------- 断面
// HSection（寸法から計算。値は有効数字3桁または4桁に丸める）
export function hSection(H, B, tw, tf, r = 0) {
  const A = sig(B * tf * 2 + (H - 2 * tf) * tw + 4 * 0.2146 * r * r, 4);
  const Ix = sig((B * Math.pow(H, 3) - (B - tw) * Math.pow(H - 2 * tf, 3)) / 12
    + 4 * (0.0075 * Math.pow(r, 4) + 0.2146 * r * r * Math.pow(H / 2 - tf - 0.2234 * r, 2)), 3);
  const Iy = sig(2 * tf * Math.pow(B, 3) / 12 + (H - 2 * tf) * Math.pow(tw, 3) / 12
    + 4 * (0.0075 * Math.pow(r, 3) + 0.2146 * r * r * Math.pow(tw / 2 + 0.2234 * r, 2)), 3);
  const Zx = sig(Ix / (H / 2), 3);
  const Zy = sig(Iy / (B / 2), 3);
  const iy = sig(Math.sqrt(Iy / A), 3);
  const ix = sig(Math.sqrt(Ix / A), 3);
  // getib：圧縮フランジ＋はせいの1/6のウェブ からなるT形の、弱軸まわりの断面二次半径
  const h6 = H / 6, w = h6 - tf;
  const Ab = B * tf + w * tw + 0.2146 * Math.pow(r, 2) * 2;
  const Ib = tf * Math.pow(B, 3) / 12 + w * Math.pow(tw, 3) / 12
    + 2 * (0.0075 * Math.pow(r, 4) + 0.2146 * Math.pow(r, 2) * Math.pow((0.5 * tw + 0.2234 * r), 2));
  const ib = sig(Math.sqrt(Ib / Ab), 3);
  const Af = sig(tf * B, 4);
  const name = "H-" + [H, B, tw, tf].map((d) => (d % 1 === 0 ? sf(d, 0) : sf(d, 1))).join("×");
  return { kind: "h", name, H, B, tw, tf, r, A, Ix, Iy, Zx, Zy, ix, iy, ib, Af };
}

// core.ManualSection（断面性能を直接与える。H・Af はダミーの HSection(1,1,1,1) の値）
export function manualSection(name, fbdeg, A, Ix, Iy, Zx, Zy, ib) {
  return { kind: "manual", name, fbdeg, A, Ix, Iy, Zx, Zy, iy: ib, ib, H: 1, Af: 1 };
}

// ---------------------------------------------------------------- 荷重
// TrapezoidUniformLoad(pos, wlength, taper, w)：台形分布荷重
function trapezoid(pos, wlength, taper, w) {
  if (taper > wlength / 2) throw new Error("テーパー長さが線荷重長さの半分を超えています。");
  return { pos, wlength, taper, w };
}
// TrapezoidUniformLoad.getUniformLoadAt(x)
function loadAt(L, x) {
  const pos0 = L.pos, taper = L.taper, wtl = L.w, wlength = L.wlength;
  let w = 0;
  if (0 <= x && x < pos0) w = 0;
  else if (pos0 <= x && x < (pos0 + taper)) w = wtl / taper * (x - pos0);
  else if (pos0 + taper <= x && x <= (pos0 + wlength - taper)) w = wtl;
  else if ((pos0 + wlength - taper) <= x && x < (pos0 + wlength)) w = -wtl / taper * (x - pos0 - wlength);
  else if ((pos0 + wlength) < x) w = 0;
  return w;
}

// ---------------------------------------------------------------- 単純梁（BothEndSupportedBeam、両端ピン）
// 分布荷重：getSimpleSupportResult(double[][] wdist, EI)。荷重を1000区間に分け、区間ごとの式を足し合わせる
function uniformResult(lb, xs, ws, EI) {
  const n = xs.length;
  const q = new Float64Array(n), m = new Float64Array(n), t = new Float64Array(n), d = new Float64Array(n);
  for (let i = 0; i < n - 1; i++) {
    const a = xs[i];
    const b = xs[i + 1] - xs[i];
    const c = lb - a - b;
    const w = (ws[i + 1] + ws[i]) / 2;
    const R1 = w * b * (2 * c + b) / (2.0 * lb);
    const C32 = w * Math.pow(a + b, 4) / 24.0 - w * Math.pow(a, 4) / 24.0;
    const C31 = -w * b * lb * (2 * a + b) / 6.0 - C32 / lb;
    const C21 = C31 + w / 6.0 * Math.pow(a + b, 3);
    const C22 = -w * Math.pow(a, 4) / 24.0;
    const C11 = C21 - w * Math.pow(a, 3) / 6.0;
    const C12 = 0;
    for (let j = 0; j < n; j++) {
      const x = xs[j];
      if (x < a) {
        q[j] += -R1;
        m[j] += R1 * x;
        t[j] += -(0.5 * R1 * Math.pow(x, 2) + C11) / EI;
        d[j] += -(R1 * Math.pow(x, 3) / 6.0 + C11 * x + C12) / EI;
      } else if (a <= x && x <= a + b) {
        q[j] += w * (x - a) - R1;
        m[j] += -w * 0.5 * Math.pow(x, 2) + (R1 + w * a) * x - w * Math.pow(a, 2) * 0.5;
        t[j] += -(-w / 6.0 * Math.pow(x, 3) + (R1 + w * a) * 0.5 * Math.pow(x, 2) - w * Math.pow(a, 2) * x / 2.0 + C21) / EI;
        d[j] += -(-w / 24.0 * Math.pow(x, 4) + (R1 + w * a) / 6.0 * Math.pow(x, 3) - w * Math.pow(a, 2) * Math.pow(x, 2) / 4.0 + C21 * x + C22) / EI;
      } else if (a + b < x) {
        q[j] += w * b - R1;
        m[j] += R1 * x - w * b * (x - a - 0.5 * b);
        t[j] += -((R1 - w * b) * 0.5 * Math.pow(x, 2) + w * b * (a + 0.5 * b) * x + C31) / EI;
        d[j] += -((R1 - w * b) / 6.0 * Math.pow(x, 3) + w * b * (a + 0.5 * b) * Math.pow(x, 2) / 2.0 + C31 * x + C32) / EI;
      }
    }
  }
  return { q, m, t, d };
}

// 集中荷重：getSimpleSupportResult(ConcentrateLoad P, EI, x)
function pointResult(lb, a, p, EI, x) {
  const r1 = (lb - a) / lb * p;
  let t = (-r1 / 2.0 * Math.pow(x, 2) + p * a * lb / 3.0
    + p * Math.pow(a, 3) / (6.0 * lb) - p * Math.pow(a, 2) * 0.5) / EI;
  let d = (-r1 / 6.0 * Math.pow(x, 3) + p * a * lb / 3.0 * x
    + p * Math.pow(a, 3) * x / (6.0 * lb) - p * Math.pow(a, 2) * 0.5 * x) / EI;
  let q = -r1;
  let m = r1 * x;
  if (a <= x && x <= lb) {
    q += p;
    m += p * a - p * x;
    t += (p * Math.pow(a, 2) * 0.5 + p / 2.0 * Math.pow(x, 2) - p * a * x) / EI;
    d += (p * Math.pow(a, 2) * 0.5 * x + p / 6.0 * Math.pow(x, 3)
      - p * a * 0.5 * Math.pow(x, 2) - p * Math.pow(a, 3) / 6.0) / EI;
  }
  return [q, m, t, d];
}

// Distribution.getDistributionMaxValue：絶対値の大きい方（ほぼ同じなら最小値の側）
function maxAbsSigned(v) {
  let mx = -Infinity, mn = Infinity;
  for (const x of v) { if (x > mx) mx = x; if (x < mn) mn = x; }
  return Math.abs(mx) > Math.abs(mn) + 1e-6 ? mx : mn;
}

// BothEndSupportedBeam.calc(EI, LoadCase(1,…), false)。両端ピンなので端部モーメントの補正は0（足しても値は変わらない）
export function simpleBeam(lb, uniforms, points, EI) {
  const dx = lb / (NUM - 1);
  const xs = new Float64Array(NUM);
  for (let i = 0; i < NUM; i++) xs[i] = dx * i;
  // getTotalUniformLoad：荷重がなければ 0 の荷重を1つ
  const W = uniforms.length ? uniforms.map((u) => trapezoid(u.pos, u.wlength, u.taper, u.w * 1)) : [trapezoid(0, 0, 0, 0)];
  const ws = new Float64Array(NUM);
  for (const L of W) for (let j = 0; j < NUM; j++) ws[j] += loadAt(L, xs[j]);
  const r = uniformResult(lb, xs, ws, EI);
  const q = r.q, m = r.m, t = r.t, d = r.d;
  // getTotalConcentrateLoad：0 < 位置 ≦ lb の集中荷重だけを使う
  let P = points.filter((c) => !(c.pos <= 0 || c.pos > lb)).map((c) => ({ p: 1 * c.p, pos: c.pos }));
  if (!P.length) P = [{ p: 0, pos: 0 }];
  for (const c of P) {
    for (let j = 0; j < NUM; j++) {
      const v = pointResult(lb, c.pos, c.p, EI, xs[j]);
      q[j] += v[0]; m[j] += v[1]; t[j] += v[2]; d[j] += v[3];
    }
  }
  return {
    EI, x: xs, w: ws, Q: q, M: m, D: d, P: P.filter((c) => c.p !== 0),
    Qmax: maxAbsSigned(q), Mmax: maxAbsSigned(m), Dmax: maxAbsSigned(d),
  };
}

// ---------------------------------------------------------------- calc 1件の計算（SteelMemberCalculator2.InputInfo.BeamBendingCalc ＋ stirrup）
//
// input = {
//   name, l,                                  … 部材名、部材長 lb(mm)
//   sec,                                      … hSection(...) か manualSection(...)
//   mat: "ss400forshort" など,                … <material> の文字（大文字小文字もそのまま）
//   fbdeg: "false" / "true" / "true-lb-3000", … <isfbdegration> の文字
//   N,                                        … 軸力(N)
//   loads: [{ key, name, value }],            … <loads>（value は kN/m² などの数値）
//   uniform:   [{ strong, w, key }],          … 等分布 w(m)×value
//   interval:  [{ strong, w, bnum, key }],    … 等間隔の集中荷重 value×w(kN)×1000 を bnum 本
//   taper:     [{ strong, sl, tl, wl, w, key }],
//   pointload: [{ strong, pl, p, key }],      … 位置 pl(mm) に value×p(N)
// }
export function calcMember(input) {
  const lb = input.l;
  const sec = input.sec;
  const matname = input.mat;
  let st;
  if (matname.includes("ss400")) st = STEELS.ss400;
  else if (matname.includes("sm490")) st = STEELS.sm490;
  else throw new Error("ss400かsm490を選択してください。");

  // 許容応力度 fb・fc
  const flag = javaSplit(String(input.fbdeg).trim(), "-lb-");
  let lb2 = lb;
  if (flag.length === 2) lb2 = javaParseDouble(flag[1]);
  const deg = flag[0].toLowerCase() === "true";
  const ft = ftOf(st);
  let fb, fc, islong;
  // 解説用：どの式で fb・fc を決めたか
  const how = { deg, lb2, fbd: null, fcd: null, manual: sec.kind === "manual" };
  if (deg) { how.fbd = fbSimplifiedDetail(st, lb2, sec, 1.0); how.fcd = fcSustainedDetail(st, lb2 / sec.iy); }
  if (deg && matname.includes("forsustained")) {
    fb = fbSimplified(st, lb2, sec, 1.0);
    if (sec.kind === "manual") fb = sec.fbdeg * ft;
    fc = fcSustained(st, lb2 / sec.iy);
    islong = true;
  } else if (deg && matname.includes("forshort")) {
    fb = fbSimplified(st, lb2, sec, 1.0) * 1.5;
    if (sec.kind === "manual") fb = sec.fbdeg * ft * 1.5;
    fb = Math.min(st.F, fb);
    fc = fcSustained(st, lb2 / sec.iy) * 1.5;
    islong = false;
  } else if (!deg && matname.includes("forsustained")) {
    fb = ft; fc = ft; islong = true;
  } else if (!deg && matname.includes("forshort")) {
    fb = st.F; fc = st.F; islong = false;
  } else throw new Error("<material>に'forsustained'か'forshort'を入れてください");

  // 荷重を荷重名ごと・強軸/弱軸ごとにまとめる（xmlTagUtils.set○○Tag → LoadInfo）
  const L = input.loads;
  const mk = () => L.map((ld) => ({ name: String(ld.name).trim(), uni: [], con: [], on: false }));
  const S = mk(), Wk = mk();
  const find = (key) => L.findIndex((ld) => String(key).trim().toLowerCase() === String(ld.key).toLowerCase().trim());
  for (const u of input.uniform || []) {
    const j = find(u.key); if (j < 0) continue;
    const to = u.strong ? S[j] : Wk[j];
    to.uni.push(trapezoid(0, lb, 0, u.w * L[j].value)); to.on = true;
  }
  for (const u of input.interval || []) {
    const n = Math.trunc(u.bnum);
    const j = find(u.key); if (j < 0) continue;
    const to = u.strong ? S[j] : Wk[j];
    const p = L[j].value * u.w * 1e3;
    for (let k = 1; k <= n; k++) { to.con.push({ p, pos: lb * k / (n + 1) }); to.on = true; }
  }
  for (const u of input.taper || []) {
    const j = find(u.key); if (j < 0) continue;
    const to = u.strong ? S[j] : Wk[j];
    to.uni.push(trapezoid(u.sl, u.wl, u.tl, u.w * L[j].value)); to.on = true;
  }
  for (const u of input.pointload || []) {
    const j = find(u.key); if (j < 0) continue;
    const to = u.strong ? S[j] : Wk[j];
    to.con.push({ p: L[j].value * u.p, pos: u.pl }); to.on = true;
  }
  const lists = (arr, suffix) => {
    const nw = [], dw = [], nc = [], dc = [];
    for (const g of arr) {
      if (!g.on) continue;
      if (g.uni.length) { nw.push(g.name + suffix); dw.push(g.uni); }
      if (g.con.length) { nc.push(g.name + suffix); dc.push(g.con); }
    }
    return { nw, dw, nc, dc };
  };
  const sL = lists(S, "s"), wL = lists(Wk, "w");

  // stirrup.checkD（強軸）→ checkL（弱軸）
  const EIx = st.E * sec.Ix, EIy = st.E * sec.Iy;
  const cases = [];
  const analysis = (g) => {
    const names = [];
    for (const nm of [...g.nw, ...g.nc]) if (!names.some((x) => x.trim() === nm.trim())) names.push(nm);
    for (const nm of names) {
      let EI0, Z, axis;
      // 元のコードのまま：名前に "s" を含めば強軸の EI・Z を使う（荷重名に s が入っていると弱軸でも強軸扱いになる）
      if (nm.includes("s")) { EI0 = EIx; Z = sec.Zx; axis = "s"; }
      else if (nm.includes("w")) { EI0 = EIy; Z = sec.Zy; axis = "w"; }
      else throw new Error(nm + "は、弱軸か強軸か判定できません");
      let uni = [], con = [];
      g.nw.forEach((x, j) => { if (x === nm) uni = g.dw[j]; });
      g.nc.forEach((x, j) => { if (x === nm) con = g.dc[j]; });
      const b = simpleBeam(lb, uni, con, EI0);
      cases.push({
        name: nm, axisUsed: axis, Z, beam: b,
        M: Math.abs(b.Mmax), Q: Math.abs(b.Qmax), sb: Math.abs(b.Mmax / Z), d: b.Dmax,
      });
    }
  };
  analysis(sL);
  analysis(wL);

  // stirrup.getTableValue：強軸・弱軸ごとに足し合わせる（名前に s を含むか、w を含むかで分ける）
  const sigmaB = [0, 0], delta = [0, 0], Qend = [0, 0];
  let case1 = "", caseS = "", caseW = "", f1 = true;
  for (const c of cases) {
    const low = c.name.toLowerCase();
    let k = -1;
    if (low.includes("s")) k = 0; else if (low.includes("w")) k = 1;
    c.sumAxis = k === 0 ? "s" : k === 1 ? "w" : "";
    if (k < 0) continue;
    sigmaB[k] += c.sb; delta[k] += c.d; Qend[k] += c.Q / 1000;
    const add = (f1 ? "" : "+") + c.name;
    case1 += add;
    if (k === 0) caseS += add; else caseW += add;
    f1 = false;
  }

  // stirrup.outputDatabaseValue：検定比と、計算書の1ページ目に出る文字
  const N = input.N;
  const ratio = (sigmaB[1] + sigmaB[0]) / fb + N / fc / sec.A;
  const dd = delta[0], dd2 = delta[1];
  const lbOut = lb; // setValuesForOutput(fb, lb, N, fc)：たわみの比（分の1）にも部材長 lb を使う
  const judge = javaDouble(round(ratio, 3)) + (ratio <= 1.0 ? " 【OK】" : "【!!!!!!NG!!!!!】");
  const db = [
    input.name,
    sec.name + "　　　" + df(lbOut / 1000, 2) + "m",
    df(N / 1000.0, 2) + "kN",
    judge,
    dd > 0 ? df(dd, 2) + "mm" : " - ",
    dd > 0 ? df(lbOut / dd, 1) + "分の1" : " - ",
    dd > 0 ? df(Qend[0], 1) + "kN" : " - ",
    dd2 > 0 ? df(dd2, 2) + "mm" : " - ",
    dd2 > 0 ? df(lbOut / dd2, 1) + "分の1" : " - ",
    dd2 > 0 ? df(Qend[1], 1) + "kN" : " - ",
  ];
  return {
    name: input.name, lb, lb2, sec, steel: st, ft, fb, fc, islong, N, how,
    sigmaB, delta, Qend, ratio, ok: ratio <= 1.0, case1, caseS, caseW, cases, db,
  };
}

// Java の String.split と同じ（末尾の空文字は捨てる）
function javaSplit(s, sep) {
  const a = s.split(sep);
  while (a.length > 1 && a[a.length - 1] === "") a.pop();
  return a;
}
// Double.parseDouble（前後の空白は許す。数として読めなければエラー）
function javaParseDouble(s) {
  const t = String(s).trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?[dDfF]?$/.test(t)) throw new Error(`数値として読めません: ${s}`);
  return Number(t.replace(/[dDfF]$/, ""));
}
export { javaParseDouble };
