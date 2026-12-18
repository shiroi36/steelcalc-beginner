// SteelMemberController の入力XMLを読み、calcMember() に渡す形にする（InputInfo.BeamBendingCalc の読み取り部分）
import { parseXml, text, kids, kid, attr } from "./xml.js";
import { evaluate } from "./expr.js";
import { hSection, manualSection, javaParseDouble } from "./steel.js";

const search = (els, name) => {
  const k = String(name).toLowerCase().trim();
  return els.find((e) => text(e).toLowerCase().trim() === k) ?? null;
};
const bool = (s) => String(s).trim().toLowerCase() === "true";

// xmlTagUtils.getSectionFromSectionTag
export function sectionFromTag(el) {
  if (el.attrs.size === "manual") {
    const a = (k) => evaluate(attr(el, k));
    return manualSection(attr(el, "name"), a("fbdeg"), a("A"), a("Ix"), a("Iy"), a("Zx"), a("Zy"), a("ib"));
  }
  const dim = attr(el, "size").replace("h-", "").toLowerCase().split("x");
  if (dim.length === 5 || dim.length === 4) return hSection(...dim.map(javaParseDouble));
  throw new Error(`断面 ${text(el).trim()} の size が読めません: ${attr(el, "size")}`);
}

export function readMasters(root) {
  return {
    loads: kids(kid(root, "loads"), "load"),
    sections: kids(kid(root, "sections"), "section"),
    materials: kids(kid(root, "materials"), "material"),
  };
}

export function inputFromCalc(calc, ms) {
  const beam = kid(calc, "beam");
  if (!beam) throw new Error("<beam> がありません");
  const axial = kid(calc, "axialforce");
  if (!axial) throw new Error("<axialforce> がありません");
  const section = search(ms.sections, attr(beam, "sec"));
  if (!section) throw new Error(`断面 ${attr(beam, "sec")} が <sections> にありません`);
  const material = search(ms.materials, attr(beam, "mat"));
  if (!material) throw new Error(`材料 ${attr(beam, "mat")} が <materials> にありません`);
  const fbt = kid(calc, "isfbdegration");
  if (!fbt) throw new Error("<isfbdegration> がありません");
  const loads = ms.loads.map((l) => ({ key: text(l), name: attr(l, "name"), value: evaluate(attr(l, "value")) }));
  const ev = (el, k) => evaluate(attr(el, k));
  return {
    name: text(beam).trim(),
    l: ev(beam, "l"),
    sec: sectionFromTag(section),
    secKey: text(section).trim(),
    mat: text(material).trim(),
    fbdeg: text(fbt).trim(),
    N: evaluate(text(axial).trim()),
    loads,
    uniform: kids(calc, "uniform").map((e) => ({ strong: bool(attr(e, "isstrong")), w: ev(e, "w"), key: text(e) })),
    interval: kids(calc, "interval").map((e) => ({ strong: bool(attr(e, "isstrong")), bnum: ev(e, "bnum"), w: ev(e, "w"), key: text(e) })),
    taper: kids(calc, "taper").map((e) => ({ strong: bool(attr(e, "isstrong")), sl: ev(e, "sl"), tl: ev(e, "tl"), wl: ev(e, "wl"), w: ev(e, "w"), key: text(e) })),
    pointload: kids(calc, "pointload").map((e) => ({ strong: bool(attr(e, "isstrong")), pl: ev(e, "pl"), p: ev(e, "p"), key: text(e) })),
  };
}

export function readXml(src) {
  const root = parseXml(src);
  const ms = readMasters(root);
  const calcs = kids(kid(root, "calcs"), "calc");
  return { root, masters: ms, calcs, inputs: calcs.map((c) => inputFromCalc(c, ms)) };
}
