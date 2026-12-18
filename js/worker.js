// 計算は画面を止めないよう、別スレッド（Web Worker）で行う
import { readXml } from "./engine/fromxml.js";
import { calcMember } from "./engine/steel.js";

self.onmessage = (ev) => {
  const { id, xml } = ev.data;
  try {
    const t0 = performance.now();
    const { inputs } = readXml(xml);
    const results = inputs.map(calcMember);
    self.postMessage({ id, ok: true, results, ms: performance.now() - t0 });
  } catch (e) {
    self.postMessage({ id, ok: false, error: String(e && e.message || e) });
  }
};
