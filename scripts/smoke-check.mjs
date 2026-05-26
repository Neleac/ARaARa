import { existsSync, readFileSync, readdirSync } from "node:fs";

const html = readFileSync("src/index.html", "utf8");
const css = readFileSync("src/styles.css", "utf8");
const app = readFileSync("src/app.js", "utf8");
const sw = readFileSync("src/sw.js", "utf8");
const server = readFileSync("src/server.js", "utf8");
const capture = readFileSync("scripts/capture-idle-frames.mjs", "utf8");
const vercelIgnore = readFileSync(".vercelignore", "utf8");
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const vercel = JSON.parse(readFileSync("vercel.json", "utf8"));
const manifest = JSON.parse(readFileSync("manifest.webmanifest", "utf8"));
const devDeps = pkg.devDependencies || {};

const includeFiles = vercel.builds?.[0]?.config?.includeFiles || [];
const combinedRuntime = `${html}\n${app}\n${sw}\n${JSON.stringify(includeFiles)}`;
const idleFrames = existsSync("assets/idle")
  ? readdirSync("assets/idle").filter((name) => /^waifu-idle-\d+\.png$/.test(name))
  : [];
const audioFiles = existsSync("assets/audio")
  ? readdirSync("assets/audio").filter((name) => /\.mp3$/.test(name))
  : [];
const lipsyncCounts = {
  "ara-ara": 10,
  kawaii: 28,
  ohayo: 22,
  sumimasen: 14
};
const lipsyncFramesOk = Object.entries(lipsyncCounts).every(([key, count]) => {
  const dir = `assets/lipsync/${key}`;
  return existsSync(dir) &&
    readdirSync(dir).filter((name) => /^frame-\d+\.png$/.test(name)).length === count;
});

const checks = [
  ["viewport is 600x600", /width=600, height=600/.test(html)],
  ["single display canvas exists", /id="model-canvas"/.test(html)],
  ["visible UI containers removed", !/<header|<nav|<button|toast|model-loading|speech-panel/.test(html)],
  ["module import map removed", !/type="importmap"/.test(html)],
  ["web source files live under src", existsSync("src/index.html") && existsSync("src/styles.css") && existsSync("src/app.js") && existsSync("src/sw.js") && existsSync("src/server.js")],
  ["root image and model files live under assets", existsSync("assets/favicon.png") && existsSync("assets/qr-publish.png") && existsSync("assets/waifu.vrm")],
  ["captured idle frame sequence exists", idleFrames.length === 24],
  ["runtime plays captured idle frames", /assets\/idle\/waifu-idle-/.test(app) && /FRAME_COUNT\s*=\s*24/.test(app)],
  ["2D canvas renderer exists", /getContext\("2d"/.test(app) && /drawImage/.test(app)],
  ["procedural breathing and bob removed", !/breath|bob|drift|detail|Math\.sin|scaleX|scaleY/.test(app)],
  ["audio files exist", audioFiles.length === 4],
  ["D-pad directions trigger audio", /keydown/.test(app) && /ArrowUp/.test(app) && /ArrowRight/.test(app) && /ArrowDown/.test(app) && /ArrowLeft/.test(app) && /new Audio/.test(app)],
  ["baked lipsync frame sequences exist", lipsyncFramesOk],
  ["runtime preloads voices and lipsync frames", /preloadAssets/.test(app) && /loadAudioClip/.test(app) && /assets\/lipsync\//.test(app)],
  ["runtime shows startup loading bar", /drawLoadingProgress/.test(app) && /loadingProgress/.test(app)],
  ["runtime switches to phrase lipsync frames", /assets\/lipsync\//.test(app) && /activeLipsyncKey/.test(app)],
  ["camera keyboard controls removed", !/rotationTarget|zoomTarget/.test(app)],
  ["capture imports Three from node_modules", /node_modules\/three\/build\/three\.module\.js/.test(capture) && /node_modules\/@pixiv\/three-vrm\/lib\/three-vrm\.module\.min\.js/.test(capture) && !/\/vendor\//.test(capture)],
  ["Three and VRM are not shipped at runtime", !/three|vrm|WebGLRenderer|VRMLoaderPlugin|waifu\.vrm|vendor\//i.test(combinedRuntime)],
  ["page background is black", /background:\s*#000000/.test(css)],
  ["canvas fills display", /#model-canvas/.test(css) && /width:\s*600px/.test(css) && /height:\s*600px/.test(css)],
  ["service worker registered", /serviceWorker/.test(app)],
  ["server maps public app URLs to src", /sourceFiles/.test(server) && /join\("src", basename\(pathname\)\)/.test(server)],
  ["service worker caches idle frames", /assets\/idle\/waifu-idle-/.test(sw) && /IDLE_FRAME_COUNT\s*=\s*24/.test(sw)],
  ["service worker caches audio", /assets\/audio\/ohayo\.mp3/.test(sw) && /assets\/audio\/ara-ara\.mp3/.test(sw)],
  ["service worker caches lipsync frames", /LIPSYNC_FRAME_URLS/.test(sw) && /assets\/lipsync\//.test(sw)],
  ["Vercel bundle includes src app files and runtime assets", includeFiles.includes("src/index.html") && includeFiles.includes("src/app.js") && includeFiles.includes("src/sw.js") && includeFiles.includes("assets/favicon.png") && includeFiles.includes("assets/idle/**") && includeFiles.includes("assets/audio/**") && includeFiles.includes("assets/lipsync/**") && !includeFiles.includes("assets/waifu.vrm") && !includeFiles.includes("vendor/**")],
  ["Vercel upload ignores heavy runtime files", /node_modules\//.test(vercelIgnore) && /assets\/waifu\.vrm/.test(vercelIgnore) && /assets\/qr-publish\.png/.test(vercelIgnore) && /assets\/waifu-angle-\*\.png/.test(vercelIgnore) && !/assets\/\*/.test(vercelIgnore)],
  ["package has only capture dev dependencies", !pkg.dependencies && devDeps.three && devDeps["@pixiv/three-vrm"] && Object.keys(devDeps).length === 2],
  ["manifest references png icon", manifest.icons?.[0]?.src === "assets/favicon.png"]
];

let ok = true;
for (const [label, pass] of checks) {
  console.log(`${pass ? "PASS" : "FAIL"} ${label}`);
  if (!pass) {
    ok = false;
  }
}

if (!ok) {
  process.exit(1);
}
