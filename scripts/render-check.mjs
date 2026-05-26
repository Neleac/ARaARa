import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";

const url = process.argv[2] || "http://127.0.0.1:4173";
const viewport = parseViewport(process.argv[3] || "600x600");
const out = resolve(`.tmp/araara-render-${viewport.width}x${viewport.height}.png`);
const userDataDir = resolve(`.tmp/chrome-araara-${Date.now()}`);
const chromePath = findChrome();
const port = 9223;

if (!chromePath) {
  throw new Error("Chrome was not found");
}

mkdirSync(userDataDir, { recursive: true });
mkdirSync(resolve(".tmp"), { recursive: true });

const chrome = spawn(chromePath, [
  "--headless=new",
  "--no-sandbox",
  "--disable-dev-shm-usage",
  "--enable-unsafe-swiftshader",
  "--use-angle=swiftshader",
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${userDataDir}`,
  `--window-size=${viewport.width},${viewport.height}`,
  "about:blank"
], {
  stdio: "ignore",
  windowsHide: true
});

try {
  const tab = await waitForTab(port);
  const cdp = await connectCdp(tab.webSocketDebuggerUrl);

  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: false
  });
  await cdp.send("Page.navigate", { url });

  const ready = await waitForReady(cdp);
  if (!ready.ready) {
    throw new Error(`Idle frame renderer did not become ready: ${JSON.stringify(ready)}`);
  }
  await sleep(650);
  const animated = await readDebugState(cdp);

  if (!(animated.frameCount > ready.frameCount)) {
    throw new Error(`Idle animation did not advance: ${JSON.stringify({ ready, animated })}`);
  }
  if (animated.currentFrame === ready.currentFrame) {
    throw new Error(`Idle frame sequence did not advance: ${JSON.stringify({ ready, animated })}`);
  }
  await verifyDpadAudio(cdp);

  const screenshot = await cdp.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true
  });
  writeFileSync(out, Buffer.from(screenshot.data, "base64"));

  const pixels = analyzePng(out);
  if (pixels.centerLit < 1000) {
    throw new Error(`Canvas/model area looks blank: ${JSON.stringify(pixels)}`);
  }

  console.log(JSON.stringify({ ready, animated, screenshot: out, pixels }, null, 2));
  cdp.close();
} finally {
  chrome.kill();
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

async function waitForTab(debugPort) {
  const endpoint = `http://127.0.0.1:${debugPort}/json/list`;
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

async function waitForReady(cdp) {
  let last = {};
  for (let i = 0; i < 120; i += 1) {
    const result = await cdp.send("Runtime.evaluate", {
      expression: `(() => {
        const state = window.__ARAARA_STATE__ || {};
        const canvas = document.getElementById("model-canvas");
        const rect = canvas ? canvas.getBoundingClientRect() : null;
        return JSON.stringify({
          ready: Boolean(state.ready),
          totalFrames: state.totalFrames || 0,
          loadedFrames: state.loadedFrames || 0,
          frameCount: state.frameCount || 0,
          currentFrame: state.currentFrame || 0,
          canvasWidth: rect ? Math.round(rect.width) : 0,
          canvasHeight: rect ? Math.round(rect.height) : 0
        });
      })()`,
      returnByValue: true
    });
    last = JSON.parse(result.result.value);
    if (last.ready) {
      return last;
    }
    await sleep(500);
  }
  return last;
}

async function readDebugState(cdp) {
  const result = await cdp.send("Runtime.evaluate", {
    expression: `JSON.stringify(window.__ARAARA_STATE__ || {})`,
    returnByValue: true
  });
  return JSON.parse(result.result.value);
}

async function verifyDpadAudio(cdp) {
  const directions = [
    ["ArrowUp", 38, "assets/audio/ohayo.mp3"],
    ["ArrowRight", 39, "assets/audio/kawaii.mp3"],
    ["ArrowDown", 40, "assets/audio/sumimasen.mp3"],
    ["ArrowLeft", 37, "assets/audio/ara-ara.mp3"]
  ];

  for (const [key, code, expectedUrl] of directions) {
    const before = await readDebugState(cdp);
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key,
      code: key,
      windowsVirtualKeyCode: code
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      code: key,
      windowsVirtualKeyCode: code
    });
    const after = await waitForAudioEvent(cdp, key, before.audioEvents || 0);

    if (!(after.audioEvents > (before.audioEvents || 0))) {
      throw new Error(`D-pad audio did not trigger for ${key}: ${JSON.stringify({ before, after })}`);
    }
    if (after.lastAudioDirection !== key || after.lastAudioUrl !== expectedUrl) {
      throw new Error(`D-pad audio mapping is wrong for ${key}: ${JSON.stringify(after)}`);
    }
    if (!after.activeLipsyncKey && !after.loadedLipsyncKey) {
      throw new Error(`D-pad lipsync did not activate for ${key}: ${JSON.stringify(after)}`);
    }
  }
}

async function waitForAudioEvent(cdp, key, previousEvents) {
  let last = {};
  for (let i = 0; i < 50; i += 1) {
    last = await readDebugState(cdp);
    if ((last.audioEvents || 0) > previousEvents && last.lastAudioDirection === key) {
      return last;
    }
    await sleep(100);
  }
  return last;
}

function analyzePng(path) {
  const png = readFileSync(path);
  const decoded = decodePng(png);
  let centerLit = 0;
  let centerTotal = 0;
  let bright = 0;

  const minX = Math.floor(decoded.width * 0.18);
  const maxX = Math.floor(decoded.width * 0.82);
  const minY = Math.floor(decoded.height * 0.08);
  const maxY = Math.floor(decoded.height * 0.92);

  for (let y = minY; y < maxY; y += 1) {
    for (let x = minX; x < maxX; x += 1) {
      const i = (y * decoded.width + x) * 4;
      const r = decoded.data[i];
      const g = decoded.data[i + 1];
      const b = decoded.data[i + 2];
      const a = decoded.data[i + 3];
      centerTotal += 1;
      if (a > 0 && r + g + b > 48) {
        centerLit += 1;
      }
      if (a > 0 && r + g + b > 510) {
        bright += 1;
      }
    }
  }

  return { width: decoded.width, height: decoded.height, centerLit, centerTotal, bright };
}

function decodePng(buffer) {
  const signature = buffer.slice(0, 8).toString("hex");
  if (signature !== "89504e470d0a1a0a") {
    throw new Error("Not a PNG");
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat = [];

  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.slice(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }

  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!channels) {
    throw new Error(`Unsupported PNG color type ${colorType}`);
  }

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const rgba = Buffer.alloc(width * height * 4);
  let read = 0;
  let previous = Buffer.alloc(stride);

  for (let y = 0; y < height; y += 1) {
    const filter = raw[read];
    read += 1;
    const scanline = Buffer.from(raw.slice(read, read + stride));
    read += stride;
    unfilter(scanline, previous, filter, channels);

    for (let x = 0; x < width; x += 1) {
      const src = x * channels;
      const dst = (y * width + x) * 4;
      rgba[dst] = scanline[src];
      rgba[dst + 1] = scanline[src + 1];
      rgba[dst + 2] = scanline[src + 2];
      rgba[dst + 3] = channels === 4 ? scanline[src + 3] : 255;
    }
    previous = scanline;
  }

  return { width, height, data: rgba };
}

function unfilter(line, previous, filter, bpp) {
  for (let i = 0; i < line.length; i += 1) {
    const left = i >= bpp ? line[i - bpp] : 0;
    const up = previous[i] || 0;
    const upLeft = i >= bpp ? previous[i - bpp] || 0 : 0;

    if (filter === 1) {
      line[i] = (line[i] + left) & 255;
    } else if (filter === 2) {
      line[i] = (line[i] + up) & 255;
    } else if (filter === 3) {
      line[i] = (line[i] + Math.floor((left + up) / 2)) & 255;
    } else if (filter === 4) {
      line[i] = (line[i] + paeth(left, up, upLeft)) & 255;
    }
  }
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) {
    return a;
  }
  return pb <= pc ? b : c;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseViewport(value) {
  const match = /^(\d+)x(\d+)$/.exec(value);
  if (!match) {
    throw new Error(`Invalid viewport: ${value}`);
  }
  return {
    width: Number(match[1]),
    height: Number(match[2])
  };
}
