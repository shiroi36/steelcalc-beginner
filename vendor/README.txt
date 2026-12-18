three.js r187（MIT ライセンス、three.LICENSE.txt）
three.bundle.js = build/three.module.js ＋ examples/jsm/controls/OrbitControls.js を esbuild で1つにまとめて圧縮したもの。
作り方：npm pack three → entry.js（export * from three / export { OrbitControls }）→ npx esbuild entry.js --bundle --minify --format=esm --legal-comments=inline
