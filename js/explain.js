// 解説：計算の順番に、式と代入した値を並べる。
// 値はすべて計算エンジンの結果（res）から取る。ここで別の計算をして結果を変えることはしない
// （「参考：手計算」だけは、教科書の公式で計算した値を、アプリの値と見比べるために出す）
import { term } from "./glossary.js";
import { KINDS, AXES } from "./model.js";

const n = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : "-");
const sci = (v) => {
  if (!Number.isFinite(v) || v === 0) return String(v);
  const e = Math.floor(Math.log10(Math.abs(v)));
  if (e < 5) return String(+v.toPrecision(4));
  return `${(v / 10 ** e).toFixed(2)}×10<sup>${e}</sup>`;
};
const caseLabel = (nm) => `${nm.slice(0, -1)}（${nm.endsWith("s") ? "強軸" : "弱軸"}）`;
const eq = (s) => `<div class="eq">${s}</div>`;
const step = (no, title, body, open = false) => `<details class="step"${open ? " open" : ""}><summary><span class="no">${no}</span>${title}</summary><div class="body">${body}</div></details>`;

export function explain(res, m) {
  const st = res.steel, sec = res.sec, h = res.how;
  const L = res.lb;
  const out = [];

  // ---- 0. 流れ
  out.push(`<div class="flow">
    <b>計算の流れ</b>
    <ol>
      <li>荷重を、梁の長さあたりの荷重（kN/m）や集中荷重（kN）にする</li>
      <li>断面の性能（A・I・Z）を調べる</li>
      <li>鋼材の${term("allow", "許容応力度")}（fb・fc）を決める</li>
      <li>${term("simple", "単純梁")}として、荷重ケースごとに${term("M", "M")}・${term("Q", "Q")}・${term("delta", "δ")}を求める</li>
      <li>曲げ応力度 σb = M / Z を求め、${term("ratio", "検定比")}を出す</li>
      <li>たわみと、端部のせん断力をまとめる</li>
    </ol></div>`);

  // ---- 1. 荷重
  const lrows = m.loads.map((l) => {
    const ax = AXES[l.axis];
    if (l.kind === "uniform") return `<li><b>${esc(l.name)}</b>（${ax}・${KINDS.uniform}）<br>w = q × b = ${l.q} × ${l.b} = <b>${n(l.q * l.b, 3)} kN/m</b>　梁の全長にかかります</li>`;
    if (l.kind === "taper") return `<li><b>${esc(l.name)}</b>（${ax}・${KINDS.taper}）<br>w = q × b = ${l.q} × ${l.b} = <b>${n(l.q * l.b, 3)} kN/m</b>　左端から ${l.sl} mm の位置から長さ ${l.wl} mm。両端の ${l.tl} mm は 0 から w まで直線で変わります</li>`;
    if (l.kind === "interval") return `<li><b>${esc(l.name)}</b>（${ax}・${KINDS.interval}）<br>1か所あたり P = q × A = ${l.q} × ${l.A} = <b>${n(l.q * l.A, 3)} kN</b>　梁を ${l.n + 1} 等分した位置に ${l.n} か所</li>`;
    return `<li><b>${esc(l.name)}</b>（${ax}・${KINDS.point}）<br>P = <b>${l.P} kN</b>　左端から x = ${l.x} mm の位置</li>`;
  }).join("");
  out.push(step(1, "荷重を梁にかかる形にする", `
    <p>床や壁の荷重 q（kN/m²）に${term("w", "負担幅")} b（m）を掛けて、梁の長さあたりの荷重 w（kN/m）にします。kN/m は N/mm と同じ大きさです。</p>
    <ul class="ll">${lrows || "<li>荷重がありません</li>"}</ul>
    <p>${term("case", "荷重ケース")}：同じ名前・同じ向きの荷重を1つにまとめて、次の ${res.cases.length} ケースを計算します。<br>${res.cases.map((c) => `<span class="tag">${esc(caseLabel(c.name))}</span>`).join(" ") || "（なし）"}</p>`));

  // ---- 2. 断面性能
  let secBody = `<table class="kv">
    <tr><th>断面積 A</th><td>${sci(sec.A)} mm²</td></tr>
    <tr><th>${term("I", "断面二次モーメント")} Ix（強軸）</th><td>${sci(sec.Ix)} mm⁴</td></tr>
    <tr><th>${term("Z", "断面係数")} Zx（強軸）</th><td>${sci(sec.Zx)} mm³</td></tr>
    <tr><th>Iy（弱軸）</th><td>${sci(sec.Iy)} mm⁴</td></tr>
    <tr><th>Zy（弱軸）</th><td>${sci(sec.Zy)} mm³</td></tr>
    <tr><th>${term("i", "断面二次半径")} i${sec.kind === "h" ? "y" : ""}</th><td>${n(sec.iy, 1)} mm</td></tr>
    ${sec.kind === "h" ? `<tr><th>ib（横座屈用）</th><td>${n(sec.ib, 1)} mm</td></tr>` : ""}
  </table>`;
  if (sec.kind === "h") {
    secBody += `<p>H形鋼は、寸法 H=${sec.H}、B=${sec.B}、tw=${sec.tw}、tf=${sec.tf}、r=${sec.r}（mm）から計算します（r はフィレット＝隅の丸み）。</p>
      ${eq(`A = 2·B·tf + (H − 2·tf)·tw + 0.8584·r² = ${sci(sec.A)} mm²`)}
      ${eq(`Ix = {B·H³ − (B − tw)(H − 2·tf)³} / 12 ＋（隅の丸みの分）= ${sci(sec.Ix)} mm⁴`)}
      ${eq(`Zx = Ix ÷ (H/2) = ${sci(sec.Ix)} ÷ ${sec.H / 2} = ${sci(sec.Zx)} mm³`)}
      ${eq(`iy = √(Iy / A) = √(${sci(sec.Iy)} ÷ ${sci(sec.A)}) = ${n(sec.iy, 1)} mm`)}
      <p class="note">値は計算エンジンと同じく、有効数字3桁（A は4桁）に丸めています。ib は、圧縮側のフランジとウェブのせいの 1/6 からなる T 形の断面二次半径で、横座屈の検討に使います。</p>`;
  } else {
    secBody += `<p>この断面（${esc(sec.name)}）は、ひな形の表（カタログの値）をそのまま使います。表では cm 単位の値に 100・10000 などを掛けて mm 単位にしています。</p>`;
  }
  out.push(step(2, "断面の性能を調べる", secBody));

  // ---- 3. 許容応力度
  const F = st.F, ft = res.ft;
  const longS = res.islong ? "長期" : "短期";
  let ab = `<p>鋼材は ${st.name}、${term("F", "基準強度")} F = ${F} N/mm²、ヤング係数 E = ${st.E} N/mm² です。${term("term", "長期・短期")}は <b>${longS}</b> です。</p>
    ${eq(`長期の許容引張応力度 ft = F ÷ 1.5 = ${F} ÷ 1.5 ≒ <b>${ft}</b> N/mm²（有効数字3桁）`)}`;
  if (!h.deg) {
    ab += `<p>${term("ltb", "横座屈")}を考えない設定なので、</p>
      ${eq(res.islong ? `fb = fc = ft = <b>${res.fb}</b> N/mm²` : `fb = fc = F = <b>${res.fb}</b> N/mm²（短期は長期の1.5倍＝F）`)}
      <p class="note">横座屈を考えないのは、床スラブなどで梁の上フランジが連続して押さえられている場合です。押さえがないときは「横座屈を考える」にしてください。</p>`;
  } else {
    const d = h.fbd, c = h.fcd;
    ab += `<p>${term("ltb", "横座屈")}を考えます。横補剛の間隔（座屈長さ）は lb = ${h.lb2} mm です。</p>`;
    if (h.manual) {
      ab += `${eq(`fb = fbdeg × ft${res.islong ? "" : " × 1.5"} = ${sec.fbdeg} × ${ft}${res.islong ? "" : " × 1.5"} = <b>${n(res.fb, 1)}</b> N/mm²`)}
        <p class="note">H形鋼以外の断面は、ひな形の表にある係数 fbdeg（この断面は ${sec.fbdeg}）で fb を決めます。角形鋼管のように横座屈しにくい断面は 1 です。</p>`;
    } else {
      ab += `<p>H形鋼の fb は、次の2つの式のうち大きい方を使い、ft を超えないようにします（略算式）。</p>
        ${eq(`Λ = √(π²·E / (0.6·F)) = √(π² × ${st.E} ÷ (0.6 × ${F})) = ${n(d.lmd, 1)}`)}
        ${eq(`fb₁ = {1 − 0.4·(lb/ib)² / (C·Λ²)}·ft = {1 − 0.4 × (${h.lb2} / ${d.iy})² ÷ (1.0 × ${n(d.lmd, 1)}²)} × ${ft} = ${n(d.fb1, 1)}`)}
        ${eq(`fb₂ = 89000 / (lb·h / Af) = 89000 ÷ (${h.lb2} × ${sec.H} ÷ ${d.Af}) = ${n(d.fb2, 1)}`)}
        ${eq(`長期の fb = max(fb₁, fb₂) = ${n(Math.max(d.fb1, d.fb2), 1)}${d.capped ? ` → ft = ${ft} を超えるので ${ft}` : ""} → <b>${d.fb}</b> N/mm²`)}
        ${res.islong ? "" : eq(`短期の fb = 長期 × 1.5 = ${n(d.fb * 1.5, 1)}（F = ${F} を超えないように）→ <b>${n(res.fb, 1)}</b> N/mm²`)}
        <p class="note">Af は圧縮フランジの断面積（B × tf = ${d.Af} mm²）、C は曲げモーメントの分布による係数で、このアプリでは安全側の 1.0 です。</p>`;
    }
    ab += `<p>圧縮の許容応力度 fc は、${term("i", "細長比")} λ = lb / i で決まります。</p>
      ${eq(`λ = lb / i = ${h.lb2} ÷ ${sec.iy} = ${n(c.lambda, 1)}　限界細長比 Λ' = 1500 / √(F/1.5) = ${n(c.D, 1)}`)}
      ${eq(c.short ? `λ ≦ Λ' なので fc = {1 − 0.4(λ/Λ')²} / {3/2 + 2/3·(λ/Λ')²} × F = ${c.fc} N/mm²（長期）`
        : `λ ＞ Λ' なので fc = 18 / {65·(λ/Λ')²} × F = ${c.fc} N/mm²（長期）`)}
      ${res.islong ? "" : eq(`短期の fc = 長期 × 1.5 = <b>${n(res.fc, 1)}</b> N/mm²`)}`;
  }
  ab += `<p class="sum">この計算で使う値：<b>fb = ${n(res.fb, 1)} N/mm²</b>、<b>fc = ${n(res.fc, 1)} N/mm²</b>${res.N ? "" : "（軸力がないので fc は使いません）"}</p>`;
  out.push(step(3, "許容応力度を決める", ab));

  // ---- 4. 応力
  const rows = res.cases.map((c) => `<tr><td>${esc(caseLabel(c.name))}</td><td>${n(c.M / 1e6, 2)}</td><td>${n(c.Q / 1e3, 2)}</td><td>${n(c.d, 2)}</td></tr>`).join("");
  let st4 = `<p>両端ピンの${term("simple", "単純梁")}として、ケースごとに梁を1000区間に分けて Q・M・δ の分布を計算し、それぞれの最大値を取ります。たわみには EI（E × I）を使います：強軸は E·Ix = ${sci(st.E * sec.Ix)}、弱軸は E·Iy = ${sci(st.E * sec.Iy)}（N·mm²）。</p>
    <table class="grid"><tr><th>ケース</th><th>M（kN·m）</th><th>Q（kN）</th><th>δ（mm）</th></tr>${rows}</table>`;
  // 参考：手計算（全長の等分布荷重だけのケース）
  const ref = [];
  for (const c of res.cases) {
    const ax = c.name.endsWith("s") ? "s" : "w";
    const ls = m.loads.filter((l) => l.name.trim() === c.name.slice(0, -1).trim() && l.axis === ax);
    if (ls.length && ls.every((l) => l.kind === "uniform")) {
      const w = ls.reduce((a, l) => a + l.q * l.b, 0);
      const EI = st.E * (ax === "s" ? sec.Ix : sec.Iy);
      const M = w * L * L / 8 / 1e6, Q = w * L / 2 / 1e3, d = 5 * w * L ** 4 / (384 * EI);
      ref.push(`<p><b>${esc(caseLabel(c.name))}</b>：w = ${n(w, 3)} kN/m、L = ${L} mm</p>
        ${eq(`M = wL²/8 = ${n(w, 3)} × ${L}² ÷ 8 = ${n(M, 2)} kN·m（アプリ ${n(c.M / 1e6, 2)}）`)}
        ${eq(`Q = wL/2 = ${n(Q, 2)} kN（アプリ ${n(c.Q / 1e3, 2)}）`)}
        ${eq(`δ = 5wL⁴/(384EI) = ${n(d, 2)} mm（アプリ ${n(c.d, 2)}）`)}`);
    }
  }
  if (ref.length) st4 += `<div class="ref"><b>参考：手計算の公式で確かめる</b>（梁の全長にかかる等分布荷重だけのケース）${ref.join("")}</div>`;
  out.push(step(4, "M・Q・δ を求める", st4));

  // ---- 5. 曲げ応力度と検定比
  const sr = res.cases.map((c) => `<tr><td>${esc(caseLabel(c.name))}</td><td>${n(c.M / 1e6, 2)}</td><td>${sci(c.Z)}</td><td>${n(c.sb, 1)}</td></tr>`).join("");
  const sc = res.N / sec.A;
  out.push(step(5, "曲げ応力度と検定比", `
    ${eq(`σb = M / Z　（M は N·mm、Z は mm³ で計算すると N/mm² になります）`)}
    <table class="grid"><tr><th>ケース</th><th>M（kN·m）</th><th>Z（mm³）</th><th>σb（N/mm²）</th></tr>${sr}</table>
    ${eq(`σb強 = ${n(res.sigmaB[0], 1)}、σb弱 = ${n(res.sigmaB[1], 1)} N/mm²（${term("case", "ケースごと")}の値の合計）`)}
    ${res.N ? eq(`σc = N / A = ${res.N} ÷ ${sec.A} = ${n(sc, 2)} N/mm²（軸力による圧縮）`) : ""}
    ${eq(`${term("ratio", "検定比")} = (σb強 + σb弱) / fb ${res.N ? "+ σc / fc" : ""} = (${n(res.sigmaB[0], 1)} + ${n(res.sigmaB[1], 1)}) ÷ ${n(res.fb, 1)}${res.N ? ` + ${n(sc, 2)} ÷ ${n(res.fc, 1)}` : ""} = <b>${n(res.ratio, 3)}</b>`)}
    <p class="sum ${res.ok ? "ok" : "ng"}">${n(res.ratio, 3)} ${res.ok ? "≦ 1.0 なので <b>OK</b>" : "＞ 1.0 なので <b>NG</b>（断面を大きくするか、荷重・スパン・横補剛を見直します）"}</p>`, true));

  // ---- 6. たわみ・せん断力
  const dl = (dd) => (dd > 0 ? `${n(dd, 2)} mm、L/δ = ${L} ÷ ${n(dd, 2)} = <b>${n(L / dd, 1)} 分の1</b>` : "なし");
  out.push(step(6, "たわみと端部のせん断力", `
    <p>${term("delta", "たわみ")}も、ケースごとの最大値を足し合わせます。</p>
    ${eq(`強軸方向のたわみ δ = ${dl(res.delta[0])}`)}
    ${eq(`弱軸方向のたわみ δ = ${dl(res.delta[1])}`)}
    <p class="note">たわみの制限値（何分の1以下ならよいか）は、部材の使い方や設計の方針で変わるため、このアプリでは判定しません。設計者や先輩に確認してください。</p>
    <p>端部の${term("Q", "せん断力")}（支点反力）は、梁の端のガセットプレートやボルトの検討に使います（このアプリでは接合部は検討しません）。</p>
    ${eq(`強軸 Q = ${n(res.Qend[0], 2)} kN、弱軸 Q = ${n(res.Qend[1], 2)} kN`)}`));

  return out.join("");
}
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
