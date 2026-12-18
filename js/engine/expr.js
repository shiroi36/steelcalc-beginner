// 数式の計算。XML の数値欄（w="6.05*2.5" など）を、計算エンジンが使う exp4j と同じ規則で計算する。
// 演算子の強さ（exp4j と同じ）：+ - は 500、* / % は 1000、単項の + - は 5000、^ は 10000（右から結合）
const FUNCS = {
  abs: Math.abs, acos: Math.acos, asin: Math.asin, atan: Math.atan, cbrt: Math.cbrt, ceil: Math.ceil,
  cos: Math.cos, cosh: Math.cosh, exp: Math.exp, floor: Math.floor, log: Math.log, log10: Math.log10,
  log2: Math.log2, log1p: Math.log1p, sin: Math.sin, sinh: Math.sinh, sqrt: Math.sqrt, tan: Math.tan,
  tanh: Math.tanh, expm1: Math.expm1, signum: Math.sign,
};
const CONSTS = { pi: Math.PI, "π": Math.PI, e: Math.E, "φ": 1.61803398874 };
const OPS = {
  "+": { p: 500, f: (a, b) => a + b }, "-": { p: 500, f: (a, b) => a - b },
  "*": { p: 1000, f: (a, b) => a * b }, "/": { p: 1000, f: (a, b) => a / b },
  "%": { p: 1000, f: (a, b) => a % b }, "^": { p: 10000, f: (a, b) => Math.pow(a, b), right: true },
  "u-": { p: 5000, f: (a) => -a, un: true }, "u+": { p: 5000, f: (a) => +a, un: true },
};

function tokenize(s) {
  const t = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i));
    if (num) { t.push({ k: "n", v: Number(num[0]) }); i += num[0].length; continue; }
    const id = /^[A-Za-z_π φ][A-Za-z_0-9]*/.exec(s.slice(i));
    if (id && id[0].trim()) {
      const w = id[0].trim();
      if (FUNCS[w]) t.push({ k: "f", v: w });
      else if (w in CONSTS) t.push({ k: "n", v: CONSTS[w] });
      else throw new Error(`数式に分からない文字があります: ${w}`);
      i += id[0].length; continue;
    }
    if ("+-*/%^(),".includes(c)) { t.push({ k: c }); i++; continue; }
    throw new Error(`数式に使えない文字があります: ${c}`);
  }
  // かけ算記号の省略（2(3) や (1)(2) や 2pi）を補う
  const out = [];
  for (const x of t) {
    const p = out[out.length - 1];
    if (p && (p.k === "n" || p.k === ")") && (x.k === "n" || x.k === "(" || x.k === "f")) out.push({ k: "*" });
    out.push(x);
  }
  return out;
}

export function evaluate(src) {
  const s = String(src ?? "").trim();
  if (!s) throw new Error("数式が空です");
  const toks = tokenize(s);
  const out = [], st = [];
  let prev = null;
  for (const x of toks) {
    if (x.k === "n") out.push(x);
    else if (x.k === "f") st.push(x);
    else if (x.k === "(") st.push(x);
    else if (x.k === ",") { while (st.length && st[st.length - 1].k !== "(") out.push(st.pop()); }
    else if (x.k === ")") {
      while (st.length && st[st.length - 1].k !== "(") out.push(st.pop());
      if (!st.length) throw new Error("かっこの数が合いません");
      st.pop();
      if (st.length && st[st.length - 1].k === "f") out.push(st.pop());
    } else {
      let op = x.k;
      if ((op === "-" || op === "+") && (!prev || ["(", ","].includes(prev.k) || OPS[prev.k])) op = "u" + op;
      const o = OPS[op];
      while (st.length) {
        const top = st[st.length - 1];
        if (top.k === "(" || top.k === "f") break;
        const q = OPS[top.k];
        if (o.un) break;
        if (q.p > o.p || (q.p === o.p && !o.right)) out.push(st.pop()); else break;
      }
      st.push({ k: op });
      prev = { k: op };
      continue;
    }
    prev = x;
  }
  while (st.length) {
    const x = st.pop();
    if (x.k === "(") throw new Error("かっこの数が合いません");
    out.push(x);
  }
  const v = [];
  for (const x of out) {
    if (x.k === "n") v.push(x.v);
    else if (x.k === "f") { if (!v.length) throw new Error("数式が正しくありません"); v.push(FUNCS[x.v](v.pop())); }
    else {
      const o = OPS[x.k];
      if (o.un) { if (!v.length) throw new Error("数式が正しくありません"); v.push(o.f(v.pop())); }
      else { if (v.length < 2) throw new Error("数式が正しくありません"); const b = v.pop(), a = v.pop(); v.push(o.f(a, b)); }
    }
  }
  if (v.length !== 1) throw new Error("数式が正しくありません");
  return v[0];
}
