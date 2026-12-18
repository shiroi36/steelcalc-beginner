// Java の数値の丸め・文字列化を、計算エンジン(Java)と同じ結果になるように写したもの。
// 計算エンジンの式そのものではなく「丸め方・表示の仕方」を合わせるための道具。

// double の正確な10進表記（2進→10進の誤差なしの全桁）。BigInt で求める
function exactDecimal(x) {
  // 戻り値 { neg, int: "123", frac: "4500..." }
  const neg = x < 0 || Object.is(x, -0);
  x = Math.abs(x);
  if (x === 0) return { neg, int: "0", frac: "" };
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, x);
  const hi = buf.getUint32(0), lo = buf.getUint32(4);
  const expBits = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e;
  if (expBits === 0) e = -1074; else { mant |= 1n << 52n; e = expBits - 1075; }
  if (e >= 0) return { neg, int: (mant << BigInt(e)).toString(), frac: "" };
  // x = mant / 2^-e = mant * 5^-e / 10^-e
  const k = -e;
  const s = (mant * 5n ** BigInt(k)).toString().padStart(k + 1, "0");
  let frac = s.slice(s.length - k).replace(/0+$/, "");
  return { neg, int: s.slice(0, s.length - k), frac };
}

// 10進の数字列 digits(整数部+小数部をつないだもの)を、小数 f 桁で丸める（mode: "even" | "up"）
function roundDigits(int, frac, f, mode) {
  const keep = int + frac.slice(0, f).padEnd(f, "0");
  const rest = frac.slice(f);
  let up = false;
  if (rest.length) {
    const d0 = rest.charCodeAt(0) - 48;
    const tail = /[1-9]/.test(rest.slice(1));
    if (d0 > 5 || (d0 === 5 && tail)) up = true;
    else if (d0 === 5 && !tail) up = mode === "up" ? true : ((keep.charCodeAt(keep.length - 1) - 48) % 2 === 1);
  }
  let n = BigInt(keep) + (up ? 1n : 0n);
  let s = n.toString().padStart(f + 1, "0");
  return f ? s.slice(0, s.length - f) + "." + s.slice(s.length - f) : s;
}

// java.text.DecimalFormat("0.0…") と同じ（HALF_EVEN、double の正確な値で判定）
export function df(x, f) {
  if (Number.isNaN(x)) return "NaN";
  if (!Number.isFinite(x)) return (x < 0 ? "-" : "") + "∞";
  const e = exactDecimal(x);
  const s = roundDigits(e.int, e.frac, f, "even");
  return (e.neg ? "-" : "") + s;
}

// java.text.DecimalFormat("0.00E0") と同じ（仮数の小数2桁、HALF_EVEN）
export function dfE(x, f = 2) {
  if (x === 0) return (Object.is(x, -0) ? "-" : "") + "0." + "0".repeat(f) + "E0";
  const e = exactDecimal(x);
  const digits = (e.int + e.frac).replace(/^0+/, "");
  let exp = e.int === "0" ? -(e.frac.search(/[1-9]/) + 1) : e.int.length - 1;
  let s = roundDigits(digits.slice(0, 1), digits.slice(1), f, "even");
  if (s.startsWith("10")) { exp += 1; s = "1." + "0".repeat(f); }
  return (e.neg ? "-" : "") + s + "E" + exp;
}

// String.format("%.nf") と同じ（Java は最短表記の10進を HALF_UP で丸める）
export function sf(x, f) {
  const neg = x < 0;
  let s = Math.abs(x).toString();
  if (/e/i.test(s)) { const e = exactDecimal(Math.abs(x)); return (neg ? "-" : "") + roundDigits(e.int, e.frac, f, "up"); }
  const [int, frac = ""] = s.split(".");
  return (neg ? "-" : "") + roundDigits(int, frac, f, "up");
}

// new BigDecimal(x, new MathContext(n)).doubleValue() と同じ（有効数字 n 桁、HALF_UP）
export function sig(x, n) {
  if (x === 0 || !Number.isFinite(x)) return x;
  return Number(x.toPrecision(n));
}

// DesignUtils.Round と同じ（ごく小さい値は0にしてから有効数字 n 桁）
export function round(val, n) {
  if (Math.abs(val) < 0.000001) val = 0.0;
  return sig(val, n);
}

// Double.toString と同じ（最短表記。1e-3 ≦ |x| < 1e7 は小数表記、それ以外は 1.0E-4 の形）
export function javaDouble(x) {
  if (Number.isNaN(x)) return "NaN";
  if (!Number.isFinite(x)) return x > 0 ? "Infinity" : "-Infinity";
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  const a = Math.abs(x), sign = x < 0 ? "-" : "";
  const [m, ex] = a.toExponential().split("e");
  const digits = m.replace(".", "");
  const exp = Number(ex);
  if (a >= 1e-3 && a < 1e7) {
    let s;
    if (exp >= 0) {
      const int = digits.slice(0, exp + 1).padEnd(exp + 1, "0");
      const frac = digits.slice(exp + 1) || "0";
      s = int + "." + frac;
    } else {
      s = "0." + "0".repeat(-exp - 1) + digits;
    }
    return sign + s;
  }
  return sign + digits[0] + "." + (digits.slice(1) || "0") + "E" + exp;
}
