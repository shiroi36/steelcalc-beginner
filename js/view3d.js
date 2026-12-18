// 3D 図：梁（断面の形のまま立体に）・荷重・Q/M 図・たわみを表示する。強軸（たて）と弱軸（よこ）は同じ図に重ねて描く。
// 座標（単位 m）：X = 梁の長さ方向（中央が 0）、Y = 上（強軸方向の荷重は下向き＝−Y）、Z = 手前（弱軸方向の荷重は −Z 向き）。
// 断面の x 軸（強軸）は Z 方向、y 軸（弱軸）は Y 方向になる。
// 値はすべて計算エンジンの結果（res）と入力（m）から取る。ここでは計算をしない。
import * as THREE from "../vendor/three.bundle.js";

const COL = { beam: 0x8fa3b8, beamEdge: 0x334155, load: [0xf97316, 0xeab308, 0xa855f7, 0x06b6d4, 0xec4899, 0x84cc16], Q: 0x2563eb, M: 0x16a34a, D: 0x111827, base: 0x64748b, x: 0x2563eb, y: 0xdc2626, brace: 0x0ea5e9 };
const f = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : "-");
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function createViewer(root) {
  root.innerHTML = `
    <canvas class="v3c"></canvas><div class="v3l"></div>
    <div class="v3top">
      <div class="v3seg v3show"><button data-show="load">荷重</button><button data-show="Q">Q</button><button data-show="M">M</button><button data-show="D">たわみ</button></div>
      <button class="v3scbtn" data-scp="1">倍率</button>
      <div class="v3scp" hidden></div>
    </div>
    <div class="v3cases"></div>
    <div class="v3bot">
      <div class="v3view"><button data-cam="iso">斜め</button><button data-cam="front">横</button><button data-cam="top">上</button><button data-lab="1" class="v3labbtn">文字</button><button data-crd="1" class="v3crdbtn">座標</button></div>
    </div>`;
  const canvas = root.querySelector(".v3c"), labelBox = root.querySelector(".v3l");
  const noteEl = document.createElement("div"); // 説明欄は表示しない（2026-12-18 ユーザー指示）。中身だけ作る
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0xf4f7fa);
  const scene = new THREE.Scene();
  // パースのかからない表示（平行投影）。2026-12-18 ユーザー指示
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.001, 500);
  let viewH = 1; // 画面の縦の半分に入る長さ（m）。setCam で決める
  const setFrustum = () => {
    const w = root.clientWidth || 1, h = root.clientHeight || 1;
    camera.top = viewH; camera.bottom = -viewH;
    camera.right = (viewH * w) / h; camera.left = -camera.right;
    camera.updateProjectionMatrix();
  };
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(3, 6, 5);
  scene.add(sun);
  const controls = new THREE.OrbitControls(camera, canvas);
  controls.enableDamping = false;
  controls.screenSpacePanning = true;
  const group = new THREE.Group();
  scene.add(group);

  const st = { show: { load: true, Q: false, M: false, D: false }, scp: false, cam: "iso", labels: false, coords: true, scale: { load: "auto", Q: "auto", M: "auto", D: "auto" }, caseSel: "sum", m: null, sec: null, res: null, L: 6, R: 4, fitted: false, fitL: 0, secSize: 0.3 };
  let labels = [];

  // ---------------------------------------------------------------- 操作
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const g = b.closest("[data-g]")?.dataset.g;
    if (g) { st[g] = b.dataset.v; build(); return; }
    // 荷重・Q・M・たわみは、押すたびに表示／非表示（重ねて表示できる）
    if (b.dataset.show) { st.show[b.dataset.show] = !st.show[b.dataset.show]; build(); setCam(); return; }
    if (b.dataset.scp) { st.scp = !st.scp; syncUi(); return; }
    if (b.dataset.cam) { st.cam = b.dataset.cam; syncUi(); setCam(); return; }
    if (b.dataset.case != null) { st.caseSel = b.dataset.case; build(); }
    if (b.dataset.lab) { st.labels = !st.labels; syncUi(); render(); }
    if (b.dataset.crd) { st.coords = !st.coords; build(); return; }
  });
  root.querySelector(".v3scp").addEventListener("change", (e) => { const k = e.target.dataset.sc; if (!k) return; st.scale[k] = e.target.value; build(); setCam(); });
  controls.addEventListener("change", render);
  new ResizeObserver(() => resize()).observe(root);

  function resize() {
    const w = root.clientWidth, h = root.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    setFrustum();
    render();
  }
  // 視点：図全体（梁・荷重・図）が画面に収まる距離を、角の点を画面に写して求める
  function setCam() {
    // 弱軸の荷重・図は横向き（奥行き方向）なので、斜めの視点は上から見下ろす向きにする
    // 弱軸（よこ）の荷重があるときは、横向きの荷重や図も見えるよう、少し上から見下ろす
    const weak = !!st.m?.loads?.some((l) => l.axis === "w");
    const v = { iso: weak ? [0.4, 0.66, 0.64] : [0.55, 0.42, 0.72], front: [0, 0.04, 1], top: [0, 1, 0.02], end: [-1, 0.12, 0.08] }[st.cam];
    const dir = new THREE.Vector3(...v).normalize();
    let box;
    if (st.cam === "end") {
      const s = Math.max(st.secSize, 0.05) * 2.2;
      box = new THREE.Box3(new THREE.Vector3(-st.L / 2 - s, -s, -s), new THREE.Vector3(-st.L / 2 + s * 0.2, s, s));
    } else {
      box = new THREE.Box3().setFromObject(group);
      if (box.isEmpty()) box = new THREE.Box3(new THREE.Vector3(-st.L / 2, -1, -1), new THREE.Vector3(st.L / 2, 1, 1));
    }
    const c = box.getCenter(new THREE.Vector3());
    const corners = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));
    // 平行投影：カメラは十分離した位置に置き、図全体が入る大きさに枠を合わせる
    const d = box.getSize(new THREE.Vector3()).length() * 2 + 1;
    controls.target.copy(c);
    camera.position.copy(c).addScaledVector(dir, d);
    camera.near = 0.001; camera.far = d * 4;
    camera.zoom = 1;
    camera.lookAt(c);
    camera.updateMatrixWorld();
    const asp = (root.clientWidth || 1) / (root.clientHeight || 1);
    let mx = 0, my = 0;
    for (const p of corners) { const q = p.clone().applyMatrix4(camera.matrixWorldInverse); mx = Math.max(mx, Math.abs(q.x - 0)); my = Math.max(my, Math.abs(q.y)); }
    viewH = Math.max((my * 1.15) / 0.9, mx / asp / 0.8) + 1e-3; // 横は軸の名前の分だけ余白を広めに
    setFrustum();
    controls.update();
    render();
  }

  // ---------------------------------------------------------------- 描画
  function render() {
    renderer.render(scene, camera);
    // 文字（HTML）を 3D の位置に合わせて置く
    const w = root.clientWidth, h = root.clientHeight;
    const v = new THREE.Vector3();
    let html = "";
    const placed = [];
    const items = [];
    // 表示は部材優先：文字は「文字」ボタンで出す（断面の視点の寸法は常に出す）
    const show = st.labels || st.cam === "end";
    // 部材優先：文字が梁・支点・Q/M 図に重なるときは、その文字を出さない
    // （文字の四角の中の数点から画面の奥へ線を飛ばし、梁や図に当たるか調べる）
    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
    const occ = st.occ || [];
    const textW = (t, k) => [...t.replace(/<[^>]+>/g, "")].reduce((a, c) => a + (c.charCodeAt(0) < 256 ? k * 0.58 : k), 0) + 6;
    const covered = (cx, cy, wd, ht) => {
      if (!occ.length) return false;
      for (const fx of [-0.42, 0, 0.42]) for (const fy of [-0.3, 0.3]) {
        ndc.set(((cx + fx * wd) / w) * 2 - 1, -(((cy + fy * ht) / h) * 2 - 1));
        ray.setFromCamera(ndc, camera);
        if (ray.intersectObjects(occ, false).length) return true;
      }
      return false;
    };
    // 座標の目盛りの数値：文字ボタンとは別に出す。画面上で目盛りの間が狭いときは、
    // 500mm ごと → 1000mm ごと → 2000mm ごとに数値を間引く（目盛りの線はすべて描く）
    const scr = (p) => { v.copy(p).project(camera); return [(v.x + 1) / 2 * w, (1 - v.y) / 2 * h, v.z]; };
    const stride = {};
    for (const [ax, sp] of Object.entries(st.tickStep || {})) {
      const [x1, y1] = scr(sp[0]), [x2, y2] = scr(sp[1]);
      const d = Math.hypot(x2 - x1, y2 - y1);
      stride[ax] = (st.tickStrides?.[ax] || [1, 2, 4, 8, 16]).find((k) => d * k >= 30) ?? 32;
    }
    for (const l of labels) {
      if (!l.tick) continue;
      if (l.i != null && l.i % (stride[l.tick] || 1) !== 0) continue;
      const [x, y, z] = scr(l.p);
      if (z > 1 || z < -1) continue;
      if (x < -20 || x > w + 20 || y < -10 || y > h + 10) continue;
      if (covered(x, y, textW(l.t, l.c === "tickb" ? 10 : 9), 12)) continue;
      html += `<span class="tick ${l.c || ""}" style="left:${x.toFixed(0)}px;top:${y.toFixed(0)}px;${l.color ? `color:${l.color}` : ""}">${l.t}</span>`;
    }
    for (const l of show ? labels.filter((x) => !x.tick) : []) {
      v.copy(l.p).project(camera);
      if (v.z > 1 || v.z < -1) continue;
      const x = (v.x + 1) / 2 * w, y = (1 - v.y) / 2 * h;
      if (x < -40 || x > w + 40 || y < -20 || y > h + 20) continue;
      items.push({ l, x, y, wd: textW(l.t, l.c === "val" ? 13 : 11) + 4 });
    }
    // 文字は部材から離して置き、引出線でもとの位置と結ぶ（2026-12-18 ユーザー指示）
    //   梁の画面上の線から外向きに、空いていて部材・図に重ならない位置を近い順に探す
    let lead = "";
    const bA = scr(new THREE.Vector3(-(st.L || 1) / 2, 0, 0)), bB = scr(new THREE.Vector3((st.L || 1) / 2, 0, 0));
    let ux = bB[0] - bA[0], uy = bB[1] - bA[1];
    const ul = Math.hypot(ux, uy) || 1; ux /= ul; uy /= ul; // 梁の向き（画面）
    let nx = -uy, ny = ux; if (ny > 0) { nx = -nx; ny = -ny; } // 梁に直角で、画面の上向き
    const hit = (x, y, wd) => placed.some((p) => Math.abs(p.x - x) < (p.wd + wd) / 2 + 2 && Math.abs(p.y - y) < 17);
    const segs = []; // 引いた引出線（文字が引出線に乗らないように）
    // 引出線がほかの文字を横切るか（線の上の点を調べる）
    const crosses = (x1, y1, x2, y2) => { for (let k = 1; k < 10; k++) { const x = x1 + ((x2 - x1) * k) / 10, y = y1 + ((y2 - y1) * k) / 10; if (placed.some((p) => Math.abs(p.x - x) < p.wd / 2 && Math.abs(p.y - y) < 9)) return true; } return false; };
    const onSeg = (x, y, wd) => segs.some(([x1, y1, x2, y2]) => { for (let k = 1; k < 10; k++) { const px = x1 + ((x2 - x1) * k) / 10, py = y1 + ((y2 - y1) * k) / 10; if (Math.abs(px - x) < wd / 2 && Math.abs(py - y) < 9) return true; } return false; });
    for (const it of items.sort((a, b) => a.y - b.y)) {
      const l = it.l;
      let pos = null;
      if (st.cam === "end") pos = [it.x, it.y];
      else {
        const side = (it.x - bA[0]) * nx + (it.y - bA[1]) * ny; // 梁の線からどちら側か
        const sx = side < -3 ? -nx : nx, sy = side < -3 ? -ny : ny;
        // 上下のボタンの帯には置かない
        const inView = (x, y) => x - it.wd / 2 > 2 && x + it.wd / 2 < w - 2 && y > 78 && y < h - 52;
        const okBase = (x, y) => inView(x, y) && !hit(x, y, it.wd) && !covered(x, y, it.wd, 16);
        // 1回目：引出線がほかの文字を横切らない所。2回目：横切ってもよい。3回目：梁の反対側も探す
        const tries = [
          [(x, y) => okBase(x, y) && !onSeg(x, y, it.wd) && !crosses(it.x, it.y, x, y), [sx, sy]],
          [okBase, [sx, sy]],
          [okBase, [-sx, -sy]],
        ];
        if (okBase(it.x, it.y) && !onSeg(it.x, it.y, it.wd)) pos = [it.x, it.y];
        for (const [ok, [dx, dy]] of tries) {
          for (const d of [26, 40, 56, 74, 94, 116]) {
            if (pos) break;
            for (const t of [0, -18, 18, -36, 36, -60, 60, -90, 90, -120, 120]) {
              const x = it.x + dx * d + ux * t, y = it.y + dy * d + uy * t;
              if (ok(x, y)) { pos = [x, y]; break; }
            }
          }
          if (pos) break;
        }
      }
      if (!pos) continue;
      placed.push({ x: pos[0], y: pos[1], wd: it.wd });
      if (Math.hypot(pos[0] - it.x, pos[1] - it.y) > 6) {
        segs.push([it.x, it.y, pos[0], pos[1]]);
        const c = l.color || "#334155";
        lead += `<line x1="${it.x.toFixed(1)}" y1="${it.y.toFixed(1)}" x2="${pos[0].toFixed(1)}" y2="${pos[1].toFixed(1)}" stroke="${c}" stroke-width="1" opacity=".8"/><circle cx="${it.x.toFixed(1)}" cy="${it.y.toFixed(1)}" r="2.2" fill="${c}"/>`;
      }
      html += `<span class="${l.c || ""}" style="left:${pos[0].toFixed(0)}px;top:${pos[1].toFixed(0)}px;${l.color ? `color:${l.color}` : ""}">${l.t}</span>`;
    }
    if (lead) html = `<svg class="v3lead">${lead}</svg>` + html;
    labelBox.innerHTML = html;
  }
  const lab = (x, y, z, t, c, color) => labels.push({ p: new THREE.Vector3(x, y, z), t, c, color });

  function clear() {
    for (const o of [...group.children]) {
      group.remove(o);
      o.traverse((c) => { c.geometry?.dispose(); (Array.isArray(c.material) ? c.material : [c.material]).forEach((mm) => mm?.dispose()); });
    }
    labels = [];
  }

  function syncUi() {
    root.querySelectorAll("[data-g]").forEach((g) => g.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === st[g.dataset.g])));
    root.querySelectorAll("[data-cam]").forEach((b) => b.classList.toggle("on", b.dataset.cam === st.cam));
    root.querySelector(".v3labbtn").classList.toggle("on", st.labels);
    root.querySelector(".v3crdbtn").classList.toggle("on", st.coords);
    root.querySelectorAll("[data-show]").forEach((b) => b.classList.toggle("on", !!st.show[b.dataset.show]));
    root.querySelector(".v3scbtn").classList.toggle("on", st.scp);
    // 倍率：表示しているものごとに選ぶ
    const scp = root.querySelector(".v3scp");
    scp.hidden = !st.scp;
    const NAMES = { load: "荷重", Q: "Q", M: "M", D: "たわみ" };
    scp.innerHTML = Object.keys(NAMES).filter((k) => st.show[k]).map((k) => {
      const opts = k === "D"
        ? [["auto", "自動"], ["1", "×1（実寸）"], ["10", "×10"], ["20", "×20"], ["50", "×50"], ["100", "×100"]]
        : [["auto", "自動"], ["0.5", "×0.5"], ["2", "×2"], ["4", "×4"]];
      return `<label>${NAMES[k]}<select data-sc="${k}">${opts.map(([v, t]) => `<option value="${v}"${v === st.scale[k] ? " selected" : ""}>${t}</option>`).join("")}</select></label>`;
    }).join("") || `<span>表示しているものがありません</span>`;
    const cs = allCases();
    if (st.caseSel !== "sum" && !cs.some((c) => String(c.i) === st.caseSel)) st.caseSel = "sum";
    root.querySelector(".v3cases").innerHTML = (st.show.Q || st.show.M || st.show.D) && !st.scp && cs.length > 1
      ? [["sum", "合計"], ...cs.map((c) => [String(c.i), c.label])].map(([v, t]) => `<button data-case="${v}" class="${st.caseSel === v ? "on" : ""}">${esc(t)}</button>`).join("") : "";
  }
  // 荷重ケース（強軸・弱軸の両方）。ケース名の最後の1文字が s（強軸）か w（弱軸）
  function allCases() {
    const r = st.res;
    if (!r) return [];
    const list = r.cases.map((c, i) => ({ i, c, ax: c.name.slice(-1), name: c.name.slice(0, -1) }));
    const both = list.some((x) => x.ax === "s") && list.some((x) => x.ax === "w");
    for (const x of list) x.label = both ? `${x.name}（${x.ax === "w" ? "弱軸" : "強軸"}）` : x.name;
    return list;
  }
  // 選んだケース（合計なら全部）のうち、向き ax のもの
  const pickCases = (ax) => allCases().filter((x) => x.ax === ax && (st.caseSel === "sum" || String(x.i) === st.caseSel));

  // Q・M・荷重の大きさの倍率（自動に対する倍率）
  const rel = (k) => (st.scale[k] === "auto" ? 1 : Number(st.scale[k]) || 1);

  function build() {
    clear();
    syncUi();
    const m = st.m, sec = st.sec;
    const note = noteEl;
    if (!m || !(m.L > 0)) { note.textContent = "スパン L を入れてください"; render(); return; }
    const L = m.L / 1000;
    st.L = L;
    const shape = sectionShape(sec);
    st.secSize = Math.max(shape.h, shape.b);
    // 荷重の向き：強軸は −Y、弱軸は −Z。UP = 図を立てる方向（荷重と逆）、HALF = 荷重方向の断面の半分
    const UP = { s: new THREE.Vector3(0, 1, 0), w: new THREE.Vector3(0, 0, 1) };
    const HALF = { s: shape.h / 2, w: shape.b / 2 };
    const VH = Math.max(L * 0.16, st.secSize * 2); // 荷重や図の高さの目安
    ARROW_R = Math.max(L * 0.0025, st.secSize * 0.035);
    st.R = Math.hypot(L / 2, VH * 1.6) * 1.05;

    // 梁
    const beamOpacity = st.show.D ? 0.15 : st.show.Q || st.show.M ? 0.3 : 1;
    st.shape = shape.shape;
    st.occ = [];
    const bm = beamMesh(shape.shape, L, beamOpacity, null);
    group.add(bm); st.occ.push(bm);
    // 支点（ピン）：両端の下
    for (const s of [-1, 1]) {
      const g = new THREE.ConeGeometry(Math.max(shape.b, 0.08) * 0.55, Math.max(shape.h, 0.1) * 0.6, 3);
      const cone = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x475569 }));
      cone.position.set((s * L) / 2, -shape.h / 2 - Math.max(shape.h, 0.1) * 0.3, 0);
      cone.rotation.y = Math.PI / 2;
      group.add(cone); st.occ.push(cone);
    }
    // 座標軸（原点＝梁の左端の芯。X＝梁の長さ方向、Y＝上、Z＝手前。250mm ごとに目盛りと数値）
    st.tickStep = null;
    st.dMax = 0;
    st.dN = 1; // たわみの倍率（たわみを表示しているときは drawDiagram で決まる）
    // 断面の軸（右端）
    const ax0 = new THREE.Vector3(L / 2 + st.secSize * 0.15, 0, 0);
    const AL = st.secSize * 0.9 + 0.05;
    group.add(arrow(ax0, new THREE.Vector3(0, 0, 1), AL, COL.x, AL * 0.08));
    group.add(arrow(ax0, new THREE.Vector3(0, 1, 0), AL, COL.y, AL * 0.08));
    lab(ax0.x, 0, AL * 1.1, "x 強軸", "ax", "#2563eb");
    lab(ax0.x, AL * 1.1, 0, "y 弱軸", "ax", "#dc2626");
    // 寸法（スパン）
    if (st.cam !== "end") lab(L / 4, -shape.h / 2 - Math.max(shape.h, 0.1) * 1.6, 0, `L = ${m.L} mm`, "dim");
    // 横補剛（横座屈を考えるとき）
    if (m.fb?.on && st.show.load) {
      const lb = (m.fb.mode === "value" ? m.fb.lb : m.L) / 1000;
      if (lb > 0 && lb < L) for (let x = lb; x < L - 1e-6; x += lb) {
        const g = new THREE.BoxGeometry(Math.max(0.02, shape.b * 0.08), Math.max(0.02, shape.h * 0.08), shape.b * 2.2);
        const mm = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: COL.brace }));
        mm.position.set(x - L / 2, shape.h / 2, 0);
        group.add(mm);
      }
      if (lb > 0 && lb < L && st.cam !== "end") lab(-L / 2 + lb, -shape.h / 2 - st.secSize * 0.9, shape.b * 1.2, `横補剛 lb=${m.fb.mode === "value" ? m.fb.lb : m.L}mm`, "brace", "#0369a1");
    }

    if (st.cam === "end") { drawSectionDims(shape, L); render(); return; }
    // 荷重：強軸（たて）・弱軸（よこ）の両方を描く
    // 表示するものを重ねて描く。説明欄にはそれぞれの要点を1行ずつ
    const notes = [];
    if (st.show.load) {
      for (const ax of ["s", "w"]) drawLoads(m, L, UP[ax], null, HALF[ax], VH * rel("load"), ax === "w");
      if (!m.loads.length) lab(0, HALF.s + VH * 0.4, 0, "荷重はありません", "mute");
      notes.push(`荷重${m.loads.length ? "：" + esc(m.loads.map((l) => l.name).filter((x, i, a) => a.indexOf(x) === i).join("・")) : ""}`);
    }
    st.who = "";
    for (const key of ["Q", "M", "D"]) {
      if (!st.show[key]) continue;
      if (!st.res) { notes.push("Q・M・たわみは、計算すると表示されます"); break; }
      notes.push(drawDiagram(L, UP, VH, key));
    }
    if (st.who) notes.push(`荷重ケース：${esc(st.who)}`);
    // 座標軸（原点＝梁の左端の芯。X＝梁の長さ方向、Y＝上、Z＝手前）
    if (st.coords) drawCoords(L, VH, shape);
    note.innerHTML = notes.length ? notes.join("<br>") : esc(sec ? sec.label : "");

    if (!st.fitted) { st.fitted = true; setCam(); } else render();
  }

  function drawCoords(L, VH, shape) {
    const P = 0.25; // X の目盛りの間隔 250mm
    // Y・Z：たわみを表示しているときは、目盛りの数値をたわみの実寸（mm）にする（2026-12-18 ユーザー指示）
    //   画面上の長さ = 実寸 × N。目盛りの間隔は、実寸で 1・2・2.5・5 ×10^k mm のきりのよい値
    const N = st.show.D && st.dN > 0 ? st.dN : 1;
    const R0 = Math.max(P * 2, VH * 1.1, (st.show.D ? st.dMax : 0) * 1.1 + st.secSize / 2); // Y・Z の範囲（±、画面上の m）。たわんだ梁も入るように
    let step = 250, mant = 2.5; // 実寸の目盛り間隔（mm）
    if (N !== 1) {
      const want = (R0 * 1000) / N / 5;
      const e = Math.pow(10, Math.floor(Math.log10(want)));
      [mant] = [[1], [2], [2.5], [5], [10]].find(([m]) => m * e >= want * 0.999) || [10];
      if (mant === 10) { mant = 1; step = 10 * e; } else step = mant * e;
    }
    const Pw = (step * N) / 1000; // Y・Z の目盛りの間隔（画面上の m）
    const big = (i, m) => i % (m === 2.5 ? 4 : m === 5 ? 2 : 5) === 0; // 長い目盛り（きりのよい所）
    const strides = (m) => (m === 2.5 ? [1, 2, 4, 8, 16] : m === 5 ? [1, 2, 4, 10, 20] : [1, 2, 5, 10, 20]);
    st.tickStrides = { X: [1, 2, 4, 8, 16], Y: strides(mant), Z: strides(mant) };
    const R = Math.ceil(R0 / Pw - 1e-9) * Pw;
    const fmt = (v) => String(Math.round(v * 1000) / 1000);
    const o = new THREE.Vector3(-L / 2, 0, 0); // 原点
    const tk = Math.max(st.secSize * 0.12, L * 0.006); // 目盛りの線の長さ
    const AX = { X: 0xdc2626, Y: 0x16a34a, Z: 0x2563eb };
    const CSS = { X: "#b91c1c", Y: "#15803d", Z: "#1d4ed8" };
    const mat = (c) => new THREE.LineBasicMaterial({ color: c, depthTest: false, transparent: true, opacity: 0.9 });
    const seg = (pts, c) => { const g = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat(c)); g.renderOrder = 5; group.add(g); };
    const segs = (pts, c) => { const g = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mat(c)); g.renderOrder = 5; group.add(g); };
    // 画面上の目盛りの間隔を測るための2点（render で数値を間引く）
    st.tickStep = { X: [o.clone(), o.clone().add(new THREE.Vector3(P, 0, 0))], Y: [o.clone(), o.clone().add(new THREE.Vector3(0, Pw, 0))], Z: [o.clone(), o.clone().add(new THREE.Vector3(0, 0, Pw))] };
    const xb = Math.ceil(L / P - 1e-9) * P + P;
    const axes = [
      ["X", new THREE.Vector3(1, 0, 0), 0, xb, new THREE.Vector3(0, -1, 1).normalize(), P, 250, 2.5],
      ["Y", new THREE.Vector3(0, 1, 0), -R, R, new THREE.Vector3(-1, 0, 0), Pw, step, mant],
      ["Z", new THREE.Vector3(0, 0, 1), -R, R, new THREE.Vector3(-1, 0, 0), Pw, step, mant],
    ];
    // 網目：目盛りに合わせて XY・YZ・ZX の3つの平面に線（長い目盛りの所は少し濃く）
    {
      const thin = [], thick = [];
      const put = (isBig, a1, b1) => (isBig ? thick : thin).push(a1, b1);
      const V = (x, y, z) => o.clone().add(new THREE.Vector3(x, y, z));
      for (let i = 0; i <= Math.round(xb / P); i++) { const x = i * P, g = big(i, 2.5); put(g, V(x, -R, 0), V(x, R, 0)); put(g, V(x, 0, -R), V(x, 0, R)); } // XY・ZX の X 一定線
      for (let i = Math.round(-R / Pw); i <= Math.round(R / Pw); i++) {
        const v = i * Pw, g = big(i, mant);
        put(g, V(0, v, 0), V(xb, v, 0)); // XY の Y 一定線
        put(g, V(0, 0, v), V(xb, 0, v)); // ZX の Z 一定線
        put(g, V(0, v, -R), V(0, v, R)); // YZ の Y 一定線
        put(g, V(0, -R, v), V(0, R, v)); // YZ の Z 一定線
      }
      for (const [pts, op] of [[thin, 0.13], [thick, 0.3]]) {
        const g = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: op, depthWrite: false }));
        group.add(g);
      }
    }
    for (const [name, d, a, b, tdir, pw, stp, mt] of axes) {
      seg([o.clone().addScaledVector(d, a), o.clone().addScaledVector(d, b)], AX[name]);
      const ticks = [];
      const n0 = Math.round(a / pw), n1 = Math.round(b / pw);
      for (let i = n0; i <= n1; i++) {
        const p = o.clone().addScaledVector(d, i * pw);
        const bg = big(i, mt);
        ticks.push(p, p.clone().addScaledVector(tdir, tk * (bg ? 2 : 1)));
        if (i === 0) continue;
        // X の数値は梁の下・手前の外側に置く（梁に隠れないように）
        const q = name === "X" ? p.clone().add(new THREE.Vector3(0, -(shape.h / 2 + tk * 3), shape.b / 2 + tk * 3)) : p.clone().addScaledVector(tdir, tk * 4.5);
        labels.push({ p: q, t: fmt(i * stp), c: bg ? "tickb" : "", color: CSS[name], tick: name, i });
      }
      segs(ticks, AX[name]);
      const e = o.clone().addScaledVector(d, b + pw * 2 * (name === "X" ? 1 : P / pw));
      const nm = name !== "X" && N !== 1 ? `${name}（たわみ mm、×${N >= 10 ? Math.round(N) : Math.round(N * 10) / 10}）` : `${name}（mm）`;
      labels.push({ p: e, t: nm, c: "tickb", color: CSS[name], tick: name + "n" });
    }
    labels.push({ p: o.clone().addScaledVector(new THREE.Vector3(-1, -1, 0).normalize(), tk * 5), t: "0", c: "tickb", color: "#334155", tick: "O" });
  }

  // 断面を正面から見るとき：寸法と軸の名前
  function drawSectionDims(shape, L) {
    const x0 = -L / 2 - 0.001, sec = st.sec, note = noteEl;
    const h = shape.h, b = shape.b;
    let d = [];
    if (sec?.src?.kind === "h") d = [sec.src.H, sec.src.B, sec.src.tw, sec.src.tf];
    else if (sec?.size) d = (sec.size.replace(/^h-/i, "").match(/[\d.]+/g) || []).map(Number);
    lab(x0, h / 2 + b * 0.25 + 0.01, 0, sec?.group === "h" && d.length >= 4 ? `B = ${d[1]}` : `幅 ${f(b * 1000, 0)}`, "dim");
    lab(x0, 0, -b / 2 - b * 0.45 - 0.02, sec?.group === "h" && d.length >= 4 ? `H = ${d[0]}` : `せい ${f(h * 1000, 0)}`, "dim");
    if (sec?.group === "h" && d.length >= 4) lab(x0, -h / 2 - b * 0.3 - 0.02, 0, `tw = ${d[2]}　tf = ${d[3]}（mm）`, "dim");
    note.innerHTML = `断面 ${esc(sec?.label ?? "")}：x 軸（強軸）まわりに曲げると曲がりにくく、y 軸（弱軸）まわりは曲がりやすい`;
  }

  // 荷重：分布荷重は板（高さ＝大きさ）、集中荷重は矢印。荷重ごとに段を積む
  function drawLoads(m, L, up, side, half, VH, weak) {
    const ax = weak ? "w" : "s";
    // 値が数でない荷重（入力途中など）は描かない
    const ok = (l) => (l.kind === "uniform" ? [l.q, l.b] : l.kind === "taper" ? [l.q, l.b, l.sl, l.wl, l.tl] : l.kind === "point" ? [l.P, l.x] : [l.q, l.A, l.n]).every(Number.isFinite);
    const loads = m.loads.filter((l) => l.axis === ax && ok(l));
    if (!loads.length) return;
    const wv = (l) => (l.kind === "uniform" || l.kind === "taper" ? l.q * l.b : 0);
    const pv = (l) => (l.kind === "point" ? l.P : l.kind === "interval" ? l.q * l.A : 0);
    const wmax = Math.max(1e-9, ...loads.map((l) => Math.abs(wv(l))));
    const pmax = Math.max(1e-9, ...loads.map((l) => Math.abs(pv(l))));
    let base = half + st.secSize * 0.25;
    loads.forEach((l) => {
      const i = m.loads.indexOf(l); // 色は荷重の一覧の順（強軸・弱軸で重ならない）
      const color = COL.load[i % COL.load.length];
      const css = "#" + color.toString(16).padStart(6, "0");
      const P = (x, h) => new THREE.Vector3(x - L / 2, 0, 0).addScaledVector(up, h);
      if (l.kind === "uniform" || l.kind === "taper") {
        const w = wv(l), H = VH * 0.45 * Math.abs(w) / wmax;
        const pts = l.kind === "uniform" ? [[0, 0], [0, 1], [L, 1], [L, 0]] : taperPts(l, L);
        const neg = w < 0;
        const b0 = neg ? -(half + st.secSize * 0.25) : base;
        const sign = neg ? -1 : 1;
        // 面（厚さ 0）：荷重の分布の形を、荷重の向きに立てた面で描き、ふちを線で囲む
        const sh = new THREE.Shape(pts.map(([x, k]) => new THREE.Vector2(x - L / 2, b0 + sign * k * H)));
        const g = new THREE.ShapeGeometry(sh);
        if (weak) g.rotateX(Math.PI / 2); // 高さの向きを +Z（弱軸の荷重の反対側）へ
        group.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })));
        const edge = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(sh.getPoints().map((p) => new THREE.Vector3(p.x, p.y, 0))), new THREE.LineBasicMaterial({ color }));
        if (weak) edge.rotation.x = Math.PI / 2;
        group.add(edge);
        // 小さな矢印（荷重の向き）
        const n = 9;
        for (let k = 0; k <= n; k++) {
          const x = (L * k) / n;
          const kk = interp(pts, x);
          if (kk <= 0.02) continue;
          const from = P(x, b0 + sign * kk * H);
          const len = kk * H;
          const r0 = ARROW_R; ARROW_R = r0 * 0.6;
          group.add(arrow(from, up.clone().multiplyScalar(-sign), len, color, Math.min(len * 0.35, H * 0.25 + 0.01)));
          ARROW_R = r0;
        }
        const on = pts.filter(([, k]) => k > 0).map(([x]) => x);
        // 名前は荷重のかかる範囲の左から 1/4 の位置（中央の集中荷重の矢印を隠さない）
        const xm = on.length ? Math.min(...on) + (Math.max(...on) - Math.min(...on)) * 0.25 : L / 4;
        const tp = P(xm, b0 + sign * H + sign * st.secSize * 0.5);
        lab(tp.x, tp.y, tp.z, `${esc(l.name)} ${f(w, 2)} kN/m`, "ld", css);
        if (!neg) base += H + st.secSize * 0.35;
      } else {
        const p = pv(l), len = VH * (0.45 + 0.4 * Math.abs(p) / pmax);
        const xs = l.kind === "point" ? [l.x / 1000] : Array.from({ length: Math.max(0, Math.trunc(l.n)) }, (_, k) => (L * (k + 1)) / (Math.trunc(l.n) + 1));
        let first = null;
        for (const x of xs) {
          if (!(x > 0 && x <= L + 1e-9)) continue;
          const sign = p < 0 ? -1 : 1;
          const tip = P(x, sign * (half + st.secSize * 0.05));
          if (weak) tip.y += ARROW_R * 3; // 弱軸：分布荷重の面と重ならないよう、少し上に出す
          const from = tip.clone().addScaledVector(up, sign * len);
          group.add(arrow(from, up.clone().multiplyScalar(-sign), len, color, Math.min(len * 0.25, VH * 0.12)));
          first ??= from.clone().addScaledVector(up, sign * VH * 0.1).add(new THREE.Vector3(L * 0.07, 0, 0)); // 文字は矢印の根元の斜め外側（矢印を隠さない）
        }
        if (first) lab(first.x, first.y + (weak ? 0 : 0.02), first.z, `${esc(l.name)} ${f(p, 1)} kN${xs.length > 1 ? ` ×${xs.length}` : ""}`, "ld", css);
      }
    });
  }

  // Q・M 図・たわみ（強軸は縦の面、弱軸は横の面に、同じ倍率で描く）
  // 説明欄に出す文（HTML）を返す
  function drawDiagram(L, UP, VH, key) {
    const unit = { Q: ["kN", 1e-3, 2], M: ["kN·m", 1e-6, 2], D: ["mm", 1, 2] }[key];
    const data = [];
    for (const ax of ["s", "w"]) {
      const pick = pickCases(ax);
      if (!pick.length) continue;
      const xs = pick[0].c.beam.x;
      const ys = new Float64Array(xs.length);
      for (const { c } of pick) for (let i = 0; i < xs.length; i++) ys[i] += c.beam[key][i];
      let mx = 0, im = 0, mn = 0, imn = 0;
      for (let i = 0; i < ys.length; i++) { if (ys[i] > mx) { mx = ys[i]; im = i; } if (ys[i] < mn) { mn = ys[i]; imn = i; } }
      data.push({ ax, xs, ys, mx, im, mn, imn, big: Math.max(mx, -mn) });
    }
    if (!data.length) return "荷重がありません";
    const both = data.length > 1;
    const axName = (ax) => (both ? (ax === "w" ? "弱軸 " : "強軸 ") : "");
    const all = allCases();
    const who = st.caseSel === "sum" ? (all.length > 1 ? "全ケースの和" : all[0].label) : all.find((x) => String(x.i) === st.caseSel)?.label ?? "";
    const BIG = Math.max(...data.map((d) => d.big));
    const sum = data.map((d) => `${axName(d.ax)}${f(d.big * unit[1], unit[2])}`).join("／") + " " + unit[0];
    if (key === "D") {
      // 倍率：自動は最大のたわみが L の 6% に見える倍率。数字を選ぶとその倍率（×1 が実寸）
      const n = st.scale.D === "auto" ? (BIG > 0 ? Math.min(100, (st.L * 0.06) / BIG / 0.001) : 1) : Number(st.scale.D);
      const k = n * 0.001;
      st.dMax = Math.max(0, ...data.map((d) => Math.abs(d.ys[d.im]) * k)); // 画面上の最大たわみ（網目の範囲に使う）
      st.dN = n; // 座標の Y・Z の目盛りを、たわみの実寸（mm）で振るため
      // 元の位置（梁軸の点線）
      const base = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-L / 2, 0, 0), new THREE.Vector3(L / 2, 0, 0)]), new THREE.LineDashedMaterial({ color: COL.base, dashSize: L / 60, gapSize: L / 90 }));
      base.computeLineDistances();
      group.add(base);
      // たわんだ梁：断面の形のまま、強軸（Y）と弱軸（Z）のたわみを同時に与える
      const at = (d, xm) => { const t = ((xm + L / 2) / L) * (d.xs.length - 1); const i = Math.max(0, Math.min(d.xs.length - 2, Math.floor(t))); const r = t - i; return -(d.ys[i] * (1 - r) + d.ys[i + 1] * r) * k; };
      const S = data.find((d) => d.ax === "s"), Wd = data.find((d) => d.ax === "w");
      const dm = beamMesh(st.shape, L, 1, { y: (x) => (S ? at(S, x) : 0), z: (x) => (Wd ? at(Wd, x) : 0) });
      group.add(dm); st.occ.push(dm);
      for (const d of data) {
        const up = UP[d.ax];
        const p = new THREE.Vector3(d.xs[d.im] / 1000 - L / 2, 0, 0).addScaledVector(up, -d.ys[d.im] * k - st.secSize * 0.9);
        lab(p.x, p.y, p.z, `${axName(d.ax)}δ = ${f(d.ys[d.im], 2)} mm（L/${f(st.m.L / Math.max(1e-9, d.ys[d.im]), 0)}）`, "val", "#111827");
      }
      st.who = who;
      return `δmax ${esc(sum)}（×${n >= 10 ? f(n, 0) : f(n, 1)}、点線＝元の位置）`;
    }
    // 図の高さ：両方の向きで最大の値を VH に。M は引張側（荷重の向き）に描く（日本の慣例）
    const s = BIG > 0 ? (VH * 0.8 * rel(key)) / BIG : 0;
    const dirSign = key === "M" ? -1 : 1;
    const color = key === "Q" ? COL.Q : COL.M;
    const css = key === "Q" ? "#1d4ed8" : "#15803d";
    for (const d of data) {
      const { xs, ys } = d, up = UP[d.ax];
      const pt = (i) => new THREE.Vector3(xs[i] / 1000 - L / 2, 0, 0).addScaledVector(up, dirSign * ys[i] * s);
      // 面（帯）：0 の線と値の線の間を三角形でつなぐ
      const pos = [];
      const step = 4;
      for (let i = 0; i < xs.length - 1; i += step) {
        const a = i, b = Math.min(i + step, xs.length - 1);
        const a0 = new THREE.Vector3(xs[a] / 1000 - L / 2, 0, 0), b0v = new THREE.Vector3(xs[b] / 1000 - L / 2, 0, 0);
        const a1 = pt(a), b1 = pt(b);
        pos.push(...a0.toArray(), ...b0v.toArray(), ...b1.toArray(), ...a0.toArray(), ...b1.toArray(), ...a1.toArray());
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      const dg = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }));
      group.add(dg); st.occ.push(dg);
      const line = [];
      for (let i = 0; i < xs.length; i += 2) line.push(pt(i));
      line.push(pt(xs.length - 1));
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(line), new THREE.LineBasicMaterial({ color })));
      const put = (i) => { const p = pt(i).addScaledVector(up, dirSign * Math.sign(ys[i] || 1) * st.secSize * 0.8); lab(p.x, p.y, p.z, `${axName(d.ax)}${f(ys[i] * unit[1], unit[2])} ${unit[0]}`, "val", css); };
      if (d.big > 0) { put(d.mx >= -d.mn ? d.im : d.imn); if (Math.min(d.mx, -d.mn) > d.big * 0.1) put(d.mx >= -d.mn ? d.imn : d.im); }
    }
    st.who = who;
    return `${key === "Q" ? "Q" : "M（引張側）"}max ${esc(sum)}`;
  }

  function beamMesh(shape, L, opacity, deform) {
    const g = new THREE.ExtrudeGeometry(shape, { depth: L, bevelEnabled: false, steps: deform ? 80 : 1 });
    g.rotateY(-Math.PI / 2);
    g.translate(L / 2, 0, 0);
    if (deform) {
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i);
        p.setY(i, p.getY(i) + deform.y(x));
        p.setZ(i, p.getZ(i) + deform.z(x));
      }
      g.computeVertexNormals();
    }
    const mat = new THREE.MeshStandardMaterial({ color: COL.beam, metalness: 0.2, roughness: 0.55, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 });
    const mesh = new THREE.Mesh(g, mat);
    if (opacity >= 1) {
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(g, 30), new THREE.LineBasicMaterial({ color: COL.beamEdge, transparent: true, opacity: 0.5 }));
      mesh.add(e);
    }
    return mesh;
  }

  return {
    // 表示領域の大きさが変わったとき（スマホで入力のポップアップを開いたときなど）に、図全体が入るよう合わせ直す
    refit() { resize(); if (st.m) setCam(); },
    update(m, secDef, props, res) {
      // 断面が変わったときと、長さが大きく変わったときだけ視点を合わせ直す（入力中に視点が跳ねないように）
      const secChanged = st.sec?.key !== secDef?.key;
      const r = m?.L > 0 && st.fitL > 0 ? m.L / st.fitL : 0;
      const hasW = !!m?.loads?.some((l) => l.axis === "w"); // 弱軸の荷重が出入りしたら、見下ろす角度を変える
      st.m = m; st.sec = secDef ? { ...secDef, props } : null; st.res = res;
      if (secChanged || !(r > 0.67 && r < 1.5) || hasW !== st.hasW) { st.fitted = false; st.fitL = m?.L; }
      st.hasW = hasW;
      build();
    },
    resize,
  };
}

// ---------------------------------------------------------------- 部品
let ARROW_R = 0.01; // 矢印の太さ（断面の大きさに合わせて build で決める）
function arrow(from, dir, len, color, head) {
  const g = new THREE.Group();
  const d = dir.clone().normalize();
  const h = Math.max(ARROW_R * 3, Math.min(head, len * 0.5));
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(ARROW_R, ARROW_R, Math.max(1e-4, len - h), 10), mat);
  shaft.position.y = (len - h) / 2;
  const tip = new THREE.Mesh(new THREE.ConeGeometry(ARROW_R * 2.6, h, 14), mat);
  tip.position.y = len - h / 2;
  g.add(shaft, tip);
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
  g.position.copy(from);
  return g;
}
function taperPts(l, L) {
  // 台形の分布荷重の形（位置 m、大きさの割合 0〜1）
  const a = l.sl / 1000, w = l.wl / 1000, t = l.tl / 1000;
  const raw = t > 0 ? [[a, 0], [a + t, 1], [a + w - t, 1], [a + w, 0]] : [[a, 0], [a, 1], [a + w, 1], [a + w, 0]];
  // 梁の範囲（0〜L）で切る
  const at = (x) => interp(raw, x);
  const xs = [...new Set([0, L, ...raw.map(([x]) => x)])].filter((x) => x >= 0 && x <= L).sort((p, q) => p - q);
  const pts = [[xs[0], 0]];
  for (const x of xs) {
    const left = raw.filter(([rx]) => Math.abs(rx - x) < 1e-12).map(([, k]) => k);
    if (left.length > 1) for (const k of left) pts.push([x, k]); else pts.push([x, at(x)]);
  }
  pts.push([xs[xs.length - 1], 0]);
  return pts;
}
function interp(pts, x) {
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, k0] = pts[i], [x1, k1] = pts[i + 1];
    if (x >= x0 && x <= x1) return x1 === x0 ? Math.max(k0, k1) : k0 + ((k1 - k0) * (x - x0)) / (x1 - x0);
  }
  return 0;
}

// 断面の形（m）。H形鋼は寸法、それ以外は名前の数字から。読めなければ断面性能から長方形を作る
export function sectionShape(sec) {
  const S = (pts, holes = []) => { const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))); for (const h of holes) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y)))); return s; };
  const nums = (s) => (String(s ?? "").match(/[\d.]+/g) || []).map(Number);
  const k = 1 / 1000;
  const g = sec?.group, p = sec?.props;
  let d = [];
  if (sec?.src?.kind === "h") d = [sec.src.H, sec.src.B, sec.src.tw, sec.src.tf];
  else if (sec?.size) d = nums(sec.size.replace(/^h-/i, ""));
  else d = nums(sec?.name || sec?.label);
  if (g === "h" && d.length >= 4) {
    const [H, B, tw, tf] = d.map((v) => v * k);
    return { h: H, b: B, shape: S([[-B / 2, -H / 2], [B / 2, -H / 2], [B / 2, -H / 2 + tf], [tw / 2, -H / 2 + tf], [tw / 2, H / 2 - tf], [B / 2, H / 2 - tf], [B / 2, H / 2], [-B / 2, H / 2], [-B / 2, H / 2 - tf], [-tw / 2, H / 2 - tf], [-tw / 2, -H / 2 + tf], [-B / 2, -H / 2 + tf]]) };
  }
  if (g === "box" && d.length >= 2) {
    const [A, B, t] = (d.length >= 3 ? d : [d[0], d[0], d[1]]).map((v) => v * k);
    return { h: A, b: B, shape: S([[-B / 2, -A / 2], [B / 2, -A / 2], [B / 2, A / 2], [-B / 2, A / 2]], [[[-B / 2 + t, -A / 2 + t], [-B / 2 + t, A / 2 - t], [B / 2 - t, A / 2 - t], [B / 2 - t, -A / 2 + t]]]) };
  }
  if (g === "angle" && d.length >= 2) {
    const [A, B, t] = (d.length >= 3 ? d : [d[0], d[0], d[1]]).map((v) => v * k);
    return { h: A, b: B, shape: S([[-B / 2, -A / 2], [B / 2, -A / 2], [B / 2, -A / 2 + t], [-B / 2 + t, -A / 2 + t], [-B / 2 + t, A / 2], [-B / 2, A / 2]]) };
  }
  if (g === "channel" && d.length >= 4) {
    const [H, B, t1, t2] = d.map((v) => v * k);
    return { h: H, b: B, shape: S([[-B / 2, -H / 2], [B / 2, -H / 2], [B / 2, -H / 2 + t2], [-B / 2 + t1, -H / 2 + t2], [-B / 2 + t1, H / 2 - t2], [B / 2, H / 2 - t2], [B / 2, H / 2], [-B / 2, H / 2]]) };
  }
  if (g === "lip" && d.length >= 4) {
    const [H, B, C, t] = d.map((v) => v * k);
    return { h: H, b: B, shape: S([[-B / 2, -H / 2], [B / 2, -H / 2], [B / 2, -H / 2 + C], [B / 2 - t, -H / 2 + C], [B / 2 - t, -H / 2 + t], [-B / 2 + t, -H / 2 + t], [-B / 2 + t, H / 2 - t], [B / 2 - t, H / 2 - t], [B / 2 - t, H / 2 - C], [B / 2, H / 2 - C], [B / 2, H / 2], [-B / 2, H / 2]]) };
  }
  // 形が分からないとき：Z = I/(h/2) から、せい h = 2Ix/Zx、幅 b = 2Iy/Zy の長方形
  const H = p ? (2 * p.Ix) / p.Zx * k : 0.2, B = p ? (2 * p.Iy) / p.Zy * k : 0.1;
  return { h: H, b: B, shape: S([[-B / 2, -H / 2], [B / 2, -H / 2], [B / 2, H / 2], [-B / 2, H / 2]]) };
}
