import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, relative, resolve, sep } from "node:path";

const root = process.cwd();
const mode = process.argv[2] === "lipsync" ? "lipsync" : "idle";
const frameCount = Number(mode === "idle" ? process.argv[2] || 24 : 24);
const idleOutDir = resolve(root, "assets", "idle");
const lipsyncOutDir = resolve(root, "assets", "lipsync");
const chromePath = findChrome();
const debugPort = 9300 + Math.floor(Math.random() * 500);
const phraseConfigs = {
  "ara-ara": {
    frameCount: 10,
    timeline: [
      ["aa", 0.05, 0.18],
      ["rest", 0.18, 0.28],
      ["aa", 0.28, 0.42],
      ["rest", 0.42, 0.58],
      ["aa", 0.58, 0.72],
      ["rest", 0.72, 0.82],
      ["aa", 0.82, 0.95]
    ]
  },
  kawaii: {
    frameCount: 28,
    timeline: [
      ["aa", 0.02, 0.1],
      ["aa", 0.1, 0.2],
      ["ih", 0.2, 0.3],
      ["ih", 0.3, 0.38],
      ["rest", 0.38, 0.45],
      ["ee", 0.45, 0.52],
      ["ou", 0.52, 0.6],
      ["rest", 0.6, 0.67],
      ["aa", 0.67, 0.75],
      ["aa", 0.75, 0.84],
      ["ih", 0.84, 0.92],
      ["ih", 0.92, 0.98]
    ]
  },
  ohayo: {
    frameCount: 22,
    timeline: [
      ["oh", 0.02, 0.14],
      ["aa", 0.14, 0.25],
      ["ih", 0.25, 0.34],
      ["oh", 0.34, 0.44],
      ["rest", 0.44, 0.52],
      ["oh", 0.52, 0.62],
      ["aa", 0.62, 0.72],
      ["ih", 0.72, 0.82],
      ["aa", 0.82, 0.92],
      ["ou", 0.92, 0.98]
    ]
  },
  sumimasen: {
    frameCount: 14,
    timeline: [
      ["ou", 0.03, 0.16],
      ["ih", 0.16, 0.28],
      ["ih", 0.28, 0.4],
      ["aa", 0.4, 0.52],
      ["ee", 0.52, 0.68],
      ["rest", 0.68, 0.78],
      ["ih", 0.78, 0.9]
    ]
  }
};

if (!Number.isInteger(frameCount) || frameCount < 2 || frameCount > 120) {
  throw new Error("Frame count must be an integer from 2 to 120");
}

if (!chromePath) {
  throw new Error("Chrome was not found");
}

if (mode === "idle") {
  ensureOutputDirectory(idleOutDir);
  cleanOldFrames(idleOutDir, /^waifu-idle-\d+\.png$/);
} else {
  ensureOutputDirectory(lipsyncOutDir);
  for (const key of Object.keys(phraseConfigs)) {
    const outDir = resolve(lipsyncOutDir, key);
    ensureOutputDirectory(outDir);
    cleanOldFrames(outDir, /^frame-\d+\.png$/);
  }
}

const server = await startServer();
const captureUrl = `http://127.0.0.1:${server.port}/capture-idle.html`;
const userDataDir = resolve(root, ".tmp", `chrome-capture-idle-${Date.now()}`);
mkdirSync(userDataDir, { recursive: true });

const chrome = spawn(chromePath, [
  "--headless=new",
  "--no-sandbox",
  "--disable-dev-shm-usage",
  "--enable-unsafe-swiftshader",
  "--use-angle=swiftshader",
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userDataDir}`,
  "--window-size=600,600",
  "about:blank"
], {
  stdio: "ignore",
  windowsHide: true
});

try {
  const tab = await waitForTab(debugPort);
  const cdp = await connectCdp(tab.webSocketDebuggerUrl);

  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 600,
    height: 600,
    deviceScaleFactor: 1,
    mobile: false
  });
  await cdp.send("Page.navigate", { url: captureUrl });
  await waitForReady(cdp);

  if (mode === "idle") {
    for (let index = 0; index < frameCount; index += 1) {
      const dataUrl = await renderFrame(cdp, index, frameCount);
      const filename = `waifu-idle-${String(index).padStart(2, "0")}.png`;
      const outPath = resolve(idleOutDir, filename);
      writeFileSync(outPath, Buffer.from(dataUrl.split(",")[1], "base64"));
      console.log(`Wrote assets/idle/${filename}`);
    }
  } else {
    for (const [key, config] of Object.entries(phraseConfigs)) {
      const outDir = resolve(lipsyncOutDir, key);
      for (let index = 0; index < config.frameCount; index += 1) {
        const dataUrl = await renderPhraseFrame(cdp, key, index, config.frameCount);
        const filename = `frame-${String(index).padStart(2, "0")}.png`;
        const outPath = resolve(outDir, filename);
        writeFileSync(outPath, Buffer.from(dataUrl.split(",")[1], "base64"));
        console.log(`Wrote assets/lipsync/${key}/${filename}`);
      }
    }
  }

  cdp.close();
} finally {
  chrome.kill();
  await new Promise((resolveClose) => server.instance.close(resolveClose));
}

function ensureOutputDirectory(outDir) {
  const assetsDir = resolve(root, "assets");
  const rel = relative(assetsDir, outDir);
  if (rel.startsWith("..") || rel.includes(`..${sep}`)) {
    throw new Error(`Refusing to write outside assets: ${outDir}`);
  }
  mkdirSync(outDir, { recursive: true });
}

function cleanOldFrames(outDir, pattern) {
  for (const name of readdirSync(outDir)) {
    if (pattern.test(name)) {
      rmSync(resolve(outDir, name));
    }
  }
}

function startServer() {
  const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".png": "image/png",
    ".vrm": "model/gltf-binary"
  };

  const instance = createServer(async (request, response) => {
    try {
      const url = new URL(request.url || "/", "http://127.0.0.1");
      if (url.pathname === "/capture-idle.html") {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        response.end(getCaptureHtml());
        return;
      }

      let pathname = decodeURIComponent(url.pathname);
      if (pathname === "/") {
        pathname = "/index.html";
      }

      const target = normalize(join(root, pathname));
      if (!target.startsWith(root)) {
        response.writeHead(403);
        response.end("Forbidden");
        return;
      }

      const body = await readFile(target);
      response.writeHead(200, {
        "Content-Type": contentTypes[extname(target)] || "application/octet-stream",
        "Cache-Control": "no-store"
      });
      response.end(body);
    } catch {
      if (!response.headersSent) {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      }
      response.end("Not found");
    }
  });

  return new Promise((resolveServer) => {
    instance.listen(0, "127.0.0.1", () => {
      resolveServer({
        instance,
        port: instance.address().port
      });
    });
  });
}

async function renderFrame(cdp, index, total) {
  const result = await cdp.send("Runtime.evaluate", {
    expression: `window.__ARAARA_CAPTURE__.renderFrame(${index}, ${total})`,
    awaitPromise: true,
    returnByValue: true
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || "Capture frame failed");
  }
  const value = result.result.value;
  if (!/^data:image\/png;base64,/.test(value)) {
    throw new Error(`Unexpected frame data for frame ${index}`);
  }
  return value;
}

async function renderPhraseFrame(cdp, key, index, total) {
  const result = await cdp.send("Runtime.evaluate", {
    expression: `window.__ARAARA_CAPTURE__.renderPhraseFrame(${JSON.stringify(key)}, ${index}, ${total})`,
    awaitPromise: true,
    returnByValue: true
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || "Capture phrase frame failed");
  }
  const value = result.result.value;
  if (!/^data:image\/png;base64,/.test(value)) {
    throw new Error(`Unexpected phrase frame data for ${key} frame ${index}`);
  }
  return value;
}

async function waitForReady(cdp) {
  let last = {};
  for (let i = 0; i < 120; i += 1) {
    const result = await cdp.send("Runtime.evaluate", {
      expression: `JSON.stringify(window.__ARAARA_CAPTURE__ || {})`,
      returnByValue: true
    });
    last = JSON.parse(result.result.value || "{}");
    if (last.ready) {
      return last;
    }
    if (last.error) {
      throw new Error(last.error);
    }
    await sleep(500);
  }
  throw new Error(`Timed out waiting for capture page: ${JSON.stringify(last)}`);
}

async function waitForTab(port) {
  const endpoint = `http://127.0.0.1:${port}/json/list`;
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(endpoint);
      const tabs = await res.json();
      const tab = tabs.find((item) => item.type === "page" && item.webSocketDebuggerUrl);
      if (tab) {
        return tab;
      }
    } catch {
      // Chrome is still booting.
    }
    await sleep(250);
  }
  throw new Error("Timed out waiting for Chrome DevTools");
}

function connectCdp(wsUrl) {
  return new Promise((resolveConnect, rejectConnect) => {
    const socket = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();

    socket.addEventListener("open", () => {
      resolveConnect({
        send(method, params) {
          id += 1;
          socket.send(JSON.stringify({ id, method, params }));
          return new Promise((resolveSend, rejectSend) => {
            pending.set(id, { resolve: resolveSend, reject: rejectSend });
          });
        },
        close() {
          socket.close();
        }
      });
    });

    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (!message.id || !pending.has(message.id)) {
        return;
      }
      const handlers = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) {
        handlers.reject(new Error(message.error.message));
      } else {
        handlers.resolve(message.result || {});
      }
    });

    socket.addEventListener("error", rejectConnect);
  });
}

function findChrome() {
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
  ];
  return candidates.find((candidate) => existsSync(candidate));
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function getCaptureHtml() {
  return String.raw`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=600, height=600, initial-scale=1.0, user-scalable=no">
  <title>ARaARa Idle Capture</title>
  <script type="importmap">
    {
      "imports": {
        "three": "/node_modules/three/build/three.module.js",
        "three/addons/": "/node_modules/three/examples/jsm/",
        "@pixiv/three-vrm": "/node_modules/@pixiv/three-vrm/lib/three-vrm.module.min.js"
      }
    }
  </script>
  <style>
    html,
    body {
      width: 600px;
      height: 600px;
      margin: 0;
      overflow: hidden;
      background: #000000;
    }

    canvas {
      display: block;
      width: 600px;
      height: 600px;
      background: #000000;
    }
  </style>
</head>
<body>
  <canvas id="capture-canvas" width="600" height="600"></canvas>
  <script type="module">
    import * as THREE from "three";
    import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
    import { VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";

    const canvas = document.getElementById("capture-canvas");
    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: false,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance"
    });

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 20);
    const clock = new THREE.Clock();
    const trackedBones = [
      "head",
      "neck",
      "chest",
      "spine",
      "leftUpperArm",
      "leftLowerArm",
      "leftHand",
      "rightUpperArm",
      "rightLowerArm",
      "rightHand",
      "leftThumbMetacarpal",
      "leftThumbProximal",
      "leftThumbDistal",
      "leftIndexProximal",
      "leftIndexIntermediate",
      "leftIndexDistal",
      "leftMiddleProximal",
      "leftMiddleIntermediate",
      "leftMiddleDistal",
      "leftRingProximal",
      "leftRingIntermediate",
      "leftRingDistal",
      "leftLittleProximal",
      "leftLittleIntermediate",
      "leftLittleDistal",
      "rightThumbMetacarpal",
      "rightThumbProximal",
      "rightThumbDistal",
      "rightIndexProximal",
      "rightIndexIntermediate",
      "rightIndexDistal",
      "rightMiddleProximal",
      "rightMiddleIntermediate",
      "rightMiddleDistal",
      "rightRingProximal",
      "rightRingIntermediate",
      "rightRingDistal",
      "rightLittleProximal",
      "rightLittleIntermediate",
      "rightLittleDistal"
    ];
    const phraseConfigs = ${JSON.stringify(phraseConfigs)};

    let vrm = null;
    let baseRotation = 0;

    window.__ARAARA_CAPTURE__ = {
      ready: false,
      error: null
    };

    init().catch((error) => {
      console.error(error);
      window.__ARAARA_CAPTURE__.error = error.message || String(error);
    });

    async function init() {
      renderer.setSize(600, 600, false);
      renderer.setPixelRatio(1);
      renderer.setClearColor(0x000000, 1);
      if (THREE.SRGBColorSpace) {
        renderer.outputColorSpace = THREE.SRGBColorSpace;
      }

      camera.position.set(0, 1.4, 2.42);
      camera.lookAt(0, 1.34, 0);

      scene.add(new THREE.HemisphereLight(0xffffff, 0x202436, 1.25));

      const keyLight = new THREE.DirectionalLight(0xffffff, 2.35);
      keyLight.position.set(0.6, 1.8, 1.6);
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0xffc8e6, 0.9);
      fillLight.position.set(-1.4, 1.1, 1.2);
      scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(0x88ccff, 1.35);
      rimLight.position.set(1.1, 1.4, -1.6);
      scene.add(rimLight);

      vrm = await loadModel();
      prepareVrm(vrm);
      scene.add(vrm.scene);

      window.__ARAARA_CAPTURE__.renderFrame = renderFrame;
      window.__ARAARA_CAPTURE__.renderPhraseFrame = renderPhraseFrame;
      window.__ARAARA_CAPTURE__.ready = true;
    }

    function loadModel() {
      return new Promise((resolve, reject) => {
        const loader = new GLTFLoader();
        loader.register((parser) => new VRMLoaderPlugin(parser));
        loader.load(
          "/assets/waifu.vrm",
          (gltf) => {
            if (!gltf.userData.vrm) {
              reject(new Error("VRM data was not found"));
              return;
            }
            resolve(gltf.userData.vrm);
          },
          undefined,
          reject
        );
      });
    }

    function prepareVrm(model) {
      if (VRMUtils.rotateVRM0) {
        VRMUtils.rotateVRM0(model);
      }
      baseRotation = model.scene.rotation.y;
      if (VRMUtils.combineSkeletons) {
        VRMUtils.combineSkeletons(model.scene);
      }

      const box = new THREE.Box3().setFromObject(model.scene);
      const size = box.getSize(new THREE.Vector3());
      const scale = size.y > 0 ? 1.86 / size.y : 1;
      model.scene.scale.setScalar(scale);

      box.setFromObject(model.scene);
      const center = box.getCenter(new THREE.Vector3());
      model.scene.position.set(-center.x, -box.min.y - 0.02, -center.z);

      model.scene.traverse((object) => {
        object.frustumCulled = false;
      });
    }

    function renderFrame(index, total) {
      const phase = (Math.PI * 2 * index) / total;
      applyIdlePose(phase, index, total);
      vrm.update(Math.min(clock.getDelta(), 1 / 12));
      renderer.render(scene, camera);
      return canvas.toDataURL("image/png");
    }

    function renderPhraseFrame(key, index, total) {
      const phase = (Math.PI * 2 * index) / 24;
      const progress = total > 1 ? index / (total - 1) : 0;
      applyIdlePose(phase, index, 24);
      applyPhraseMouth(key, progress);
      vrm.update(Math.min(clock.getDelta(), 1 / 12));
      renderer.render(scene, camera);
      return canvas.toDataURL("image/png");
    }

    function applyIdlePose(phase, index, total) {
      resetTrackedBones();
      applyIdleExpression(index, total);

      const breath = Math.sin(phase);
      const sway = Math.sin(phase + 0.45);
      const arm = Math.sin(phase + 1.2) * 0.008;

      vrm.scene.rotation.y = baseRotation;

      setBoneRotation("spine", 0.01 + breath * 0.006, 0, -sway * 0.005);
      setBoneRotation("chest", 0.015 + breath * 0.008, 0, -sway * 0.009);
      setBoneRotation("neck", -0.01, sway * 0.006, 0);
      setBoneRotation("head", -0.025 + breath * 0.004, sway * 0.012, sway * 0.003);

      setBoneRotation("leftUpperArm", 0.08 + arm, -0.035, 1.18);
      setBoneRotation("leftLowerArm", 0.03, 0.015, 0.1);
      setBoneRotation("leftHand", 0.08, 0.04, -0.12);
      setBoneRotation("rightUpperArm", 0.08 - arm, 0.035, -1.18);
      setBoneRotation("rightLowerArm", 0.03, -0.015, -0.1);
      setBoneRotation("rightHand", 0.08, -0.04, 0.12);
      applyRelaxedHandPose();
    }

    function applyRelaxedHandPose() {
      setFingerCurl("leftIndex", 0.2, 0.18, 0.1);
      setFingerCurl("leftMiddle", 0.24, 0.2, 0.12);
      setFingerCurl("leftRing", 0.28, 0.24, 0.14);
      setFingerCurl("leftLittle", 0.32, 0.26, 0.16);
      setFingerCurl("rightIndex", 0.2, 0.18, 0.1);
      setFingerCurl("rightMiddle", 0.24, 0.2, 0.12);
      setFingerCurl("rightRing", 0.28, 0.24, 0.14);
      setFingerCurl("rightLittle", 0.32, 0.26, 0.16);

      setBoneRotation("leftThumbMetacarpal", 0.08, 0.18, -0.1);
      setBoneRotation("leftThumbProximal", 0.16, 0.05, 0);
      setBoneRotation("leftThumbDistal", 0.12, 0, 0);
      setBoneRotation("rightThumbMetacarpal", 0.08, -0.18, 0.1);
      setBoneRotation("rightThumbProximal", 0.16, -0.05, 0);
      setBoneRotation("rightThumbDistal", 0.12, 0, 0);
    }

    function setFingerCurl(prefix, proximal, intermediate, distal) {
      setBoneRotation(prefix + "Proximal", proximal, 0, 0);
      setBoneRotation(prefix + "Intermediate", intermediate, 0, 0);
      setBoneRotation(prefix + "Distal", distal, 0, 0);
    }

    function applyIdleExpression(index, total) {
      const manager = vrm.expressionManager;
      if (!manager) {
        return;
      }

      manager.resetValues();
      setExpression(manager, "relaxed", 0.28);
      setExpression(manager, "happy", 0.18);

      const center = Math.floor(total * 0.62);
      const distance = Math.abs(index - center);
      const blink = Math.max(0, 1 - distance / 1.4);
      setExpression(manager, "blink", blink);
    }

    function applyPhraseMouth(key, progress) {
      const manager = vrm.expressionManager;
      const config = phraseConfigs[key];
      if (!manager || !config) {
        return;
      }

      const phoneme = findPhrasePhoneme(config.timeline, progress);
      if (phoneme === "rest") {
        return;
      }

      setExpression(manager, phoneme, 0.92);
    }

    function findPhrasePhoneme(timeline, progress) {
      for (const item of timeline) {
        if (progress >= item[1] && progress < item[2]) {
          return item[0];
        }
      }
      return "rest";
    }

    function resetTrackedBones() {
      trackedBones.forEach((name) => {
        const bone = getBone(name);
        if (bone) {
          bone.rotation.set(0, 0, 0);
        }
      });
    }

    function setBoneRotation(name, x, y, z) {
      const bone = getBone(name);
      if (bone) {
        bone.rotation.set(x, y, z);
      }
    }

    function getBone(name) {
      return vrm?.humanoid?.getNormalizedBoneNode(name) || null;
    }

    function setExpression(manager, name, value) {
      if (manager.getExpression(name)) {
        manager.setValue(name, value);
      }
    }
  </script>
</body>
</html>`;
}
