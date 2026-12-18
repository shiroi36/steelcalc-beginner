// 小さな XML 読み取り（ブラウザでも Node でも同じ動きにするため自前で持つ）。
// 要素・属性・文字・コメント・CDATA・実体参照（&amp; など）だけを扱う。
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unesc = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
  e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
    : (ENT[e] ?? m));

export function parseXml(src) {
  const s = String(src).replace(/^﻿/, "");
  const root = { tag: "#document", attrs: {}, children: [] };
  const stack = [root];
  let i = 0;
  const top = () => stack[stack.length - 1];
  while (i < s.length) {
    if (s.startsWith("<!--", i)) {
      const j = s.indexOf("-->", i + 4);
      if (j < 0) throw new Error("コメント <!-- が閉じていません");
      i = j + 3; continue;
    }
    if (s.startsWith("<![CDATA[", i)) {
      const j = s.indexOf("]]>", i);
      if (j < 0) throw new Error("CDATA が閉じていません");
      top().children.push(s.slice(i + 9, j)); i = j + 3; continue;
    }
    if (s.startsWith("<?", i) || s.startsWith("<!", i)) {
      const j = s.indexOf(">", i);
      i = j < 0 ? s.length : j + 1; continue;
    }
    if (s[i] === "<") {
      const j = s.indexOf(">", i);
      if (j < 0) throw new Error("タグが閉じていません");
      const body = s.slice(i + 1, j);
      if (body[0] === "/") {
        const name = body.slice(1).trim();
        const t = stack.pop();
        if (!t || t.tag !== name) throw new Error(`閉じタグ </${name}> が合いません`);
      } else {
        const self = body.endsWith("/");
        const m = /^([^\s/>]+)/.exec(body);
        if (!m) throw new Error("タグ名がありません");
        const el = { tag: m[1], attrs: {}, children: [] };
        const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
        let a;
        while ((a = re.exec(body.slice(m[1].length)))) el.attrs[a[1]] = unesc(a[3] ?? a[4]);
        top().children.push(el);
        if (!self) stack.push(el);
      }
      i = j + 1; continue;
    }
    const j = s.indexOf("<", i);
    const txt = s.slice(i, j < 0 ? s.length : j);
    top().children.push(unesc(txt));
    i = j < 0 ? s.length : j;
  }
  if (stack.length !== 1) throw new Error(`<${top().tag}> が閉じていません`);
  const el = root.children.find((c) => typeof c === "object");
  if (!el) throw new Error("XML に要素がありません");
  return el;
}

// Java の getTextContent と同じ（子孫の文字をすべてつなぐ。コメントは含まない）
export const text = (el) => (typeof el === "string" ? el : el.children.map(text).join(""));
// 直下の子要素だけを名前で探す（計算エンジンの xmlController と同じ）
export const kids = (el, tag) => (el ? el.children.filter((c) => typeof c === "object" && c.tag === tag) : []);
export const kid = (el, tag) => kids(el, tag)[0] ?? null;
export const attr = (el, name) => (el && name in el.attrs ? el.attrs[name] : "");
