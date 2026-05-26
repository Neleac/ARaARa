var FRAME_COUNT = 24;
var FRAME_RATE = 12;
var CANVAS_SIZE = 600;
var BASE_SCALE = 1.35;
var Y_OFFSET = 130;
var FRAME_INTERVAL = 1000 / FRAME_RATE;
var AUDIO_URLS = {
  ArrowUp: "assets/audio/ohayo.mp3",
  ArrowRight: "assets/audio/kawaii.mp3",
  ArrowDown: "assets/audio/sumimasen.mp3",
  ArrowLeft: "assets/audio/ara-ara.mp3"
};
var LIPSYNC_CONFIGS = {
  ArrowUp: { key: "ohayo", frameCount: 22 },
  ArrowRight: { key: "kawaii", frameCount: 28 },
  ArrowDown: { key: "sumimasen", frameCount: 14 },
  ArrowLeft: { key: "ara-ara", frameCount: 10 }
};

var FRAME_URLS = [];
for (var i = 0; i < FRAME_COUNT; i += 1) {
  FRAME_URLS.push("assets/idle/waifu-idle-" + String(i).padStart(2, "0") + ".png");
}

var canvas = document.getElementById("model-canvas");
var context = canvas.getContext("2d", { alpha: false });
var frames = new Array(FRAME_COUNT);
var animationFrame = 0;
var lastFrameTime = 0;
var currentFrame = 0;
var audioClips = {};
var lipsyncFrames = {};
var activeDirection = "";
var loadedAssets = 0;
var totalAssets = FRAME_URLS.length + Object.keys(AUDIO_URLS).length + countLipsyncFrames();

window.__ARAARA_STATE__ = {
  ready: false,
  frameUrls: FRAME_URLS.slice(),
  audioUrls: Object.assign({}, AUDIO_URLS),
  lipsyncConfigs: Object.assign({}, LIPSYNC_CONFIGS),
  loadedAssets: 0,
  totalAssets: totalAssets,
  loadingProgress: 0,
  loadedFrames: 0,
  totalFrames: FRAME_COUNT,
  frameCount: 0,
  currentFrame: 0,
  audioEvents: 0,
  lipsyncEvents: 0,
  loadedLipsyncKey: "",
  activeLipsyncKey: "",
  currentLipsyncFrame: 0,
  lastAudioDirection: "",
  lastAudioUrl: "",
  lastAudioError: ""
};

function init() {
  if (!context) {
    console.error("[ARaARa] 2D canvas is unavailable");
    return;
  }

  resizeCanvas();
  drawLoadingProgress(0);
  setupInput();
  preloadAssets();

  window.addEventListener("resize", function() {
    resizeCanvas();
    drawFrame(currentFrame);
  });

  document.addEventListener("visibilitychange", function() {
    if (document.hidden) {
      stopLoop();
    } else if (window.__ARAARA_STATE__.ready) {
      lastFrameTime = 0;
      startLoop();
    }
  });

  registerServiceWorker();
}

function setupInput() {
  document.addEventListener("keydown", function(event) {
    if (!AUDIO_URLS[event.key] || event.repeat || !window.__ARAARA_STATE__.ready) {
      return;
    }

    event.preventDefault();
    playDirectionAudio(event.key);
  });
}

function playDirectionAudio(direction) {
  var clip = audioClips[direction];
  var config = LIPSYNC_CONFIGS[direction];
  if (!clip || !config) {
    return;
  }

  Object.keys(audioClips).forEach(function(key) {
    if (key !== direction) {
      audioClips[key].pause();
      audioClips[key].currentTime = 0;
    }
  });
  activeDirection = "";
  window.__ARAARA_STATE__.activeLipsyncKey = "";

  clip.currentTime = 0;
  activeDirection = direction;
  window.__ARAARA_STATE__.audioEvents += 1;
  window.__ARAARA_STATE__.lipsyncEvents += 1;
  window.__ARAARA_STATE__.activeLipsyncKey = config.key;
  window.__ARAARA_STATE__.lastAudioDirection = direction;
  window.__ARAARA_STATE__.lastAudioUrl = AUDIO_URLS[direction];
  window.__ARAARA_STATE__.lastAudioError = "";

  var promise = clip.play();
  if (promise && typeof promise.catch === "function") {
    promise.catch(function(error) {
      window.__ARAARA_STATE__.lastAudioError = error && error.message
        ? error.message
        : String(error);
      console.warn("[ARaARa] Audio playback failed", direction, error);
    });
  }
}

function buildLipsyncUrls(config) {
  var urls = [];
  for (var i = 0; i < config.frameCount; i += 1) {
    urls.push(
      "assets/lipsync/" + config.key + "/frame-" + String(i).padStart(2, "0") + ".png"
    );
  }
  return urls;
}

function loadImage(url) {
  return new Promise(function(resolve, reject) {
    var image = new Image();
    image.decoding = "async";
    image.onload = function() {
      resolve(image);
    };
    image.onerror = function() {
      reject(new Error("Failed to load image: " + url));
    };
    image.src = url;
  });
}

function preloadAssets() {
  var tasks = [];

  FRAME_URLS.forEach(function(url, index) {
    tasks.push(loadImage(url).then(function(image) {
      frames[index] = image;
      window.__ARAARA_STATE__.loadedFrames += 1;
      markAssetLoaded();
    }));
  });

  Object.keys(LIPSYNC_CONFIGS).forEach(function(direction) {
    var config = LIPSYNC_CONFIGS[direction];
    lipsyncFrames[direction] = new Array(config.frameCount);
    buildLipsyncUrls(config).forEach(function(url, index) {
      tasks.push(loadImage(url).then(function(image) {
        lipsyncFrames[direction][index] = image;
        window.__ARAARA_STATE__.loadedLipsyncKey = config.key;
        markAssetLoaded();
      }));
    });
  });

  Object.keys(AUDIO_URLS).forEach(function(direction) {
    tasks.push(loadAudioClip(AUDIO_URLS[direction]).then(function(clip) {
      audioClips[direction] = clip;
      markAssetLoaded();
    }));
  });

  Promise.all(tasks).then(function() {
    window.__ARAARA_STATE__.ready = true;
    window.__ARAARA_STATE__.loadingProgress = 1;
    setupAudioEndHandlers();
    drawFrame(0);
    startLoop();
  }).catch(function(error) {
    window.__ARAARA_STATE__.lastAudioError = error && error.message
      ? error.message
      : String(error);
    console.error("[ARaARa] Preload failed", error);
  });
}

function loadAudioClip(url) {
  return fetch(url).then(function(response) {
    if (!response.ok) {
      throw new Error("Failed to load audio: " + url);
    }
    return response.blob();
  }).then(function(blob) {
    return new Promise(function(resolve) {
      var clip = new Audio();
      var done = false;
      var objectUrl = URL.createObjectURL(blob);

      function finish() {
        if (done) {
          return;
        }
        done = true;
        resolve(clip);
      }

      clip.preload = "auto";
      clip.src = objectUrl;
      clip.addEventListener("canplaythrough", finish, { once: true });
      clip.addEventListener("canplay", finish, { once: true });
      clip.load();
      window.setTimeout(finish, 1500);
    });
  });
}

function markAssetLoaded() {
  loadedAssets += 1;
  window.__ARAARA_STATE__.loadedAssets = loadedAssets;
  window.__ARAARA_STATE__.loadingProgress = loadedAssets / totalAssets;
  drawLoadingProgress(window.__ARAARA_STATE__.loadingProgress);
}

function countLipsyncFrames() {
  return Object.keys(LIPSYNC_CONFIGS).reduce(function(total, direction) {
    return total + LIPSYNC_CONFIGS[direction].frameCount;
  }, 0);
}

function setupAudioEndHandlers() {
  Object.keys(audioClips).forEach(function(direction) {
    audioClips[direction].addEventListener("ended", function() {
      if (activeDirection === direction) {
        activeDirection = "";
        window.__ARAARA_STATE__.activeLipsyncKey = "";
      }
    });
  });
}

function startLoop() {
  if (!animationFrame && !document.hidden) {
    animationFrame = window.requestAnimationFrame(loop);
  }
}

function stopLoop() {
  if (animationFrame) {
    window.cancelAnimationFrame(animationFrame);
    animationFrame = 0;
  }
}

function loop(now) {
  animationFrame = 0;

  if (!lastFrameTime || now - lastFrameTime >= FRAME_INTERVAL) {
    lastFrameTime = now;
    if (drawActiveLipsyncFrame()) {
      startLoop();
      return;
    }
    currentFrame = (currentFrame + 1) % FRAME_COUNT;
    drawFrame(currentFrame);
  }

  startLoop();
}

function drawActiveLipsyncFrame() {
  if (!activeDirection || !lipsyncFrames[activeDirection]) {
    return false;
  }

  var clip = audioClips[activeDirection];
  var framesForPhrase = lipsyncFrames[activeDirection];
  var config = LIPSYNC_CONFIGS[activeDirection];
  if (!clip || !framesForPhrase.length || clip.ended) {
    activeDirection = "";
    window.__ARAARA_STATE__.activeLipsyncKey = "";
    return false;
  }

  var duration = Number.isFinite(clip.duration) && clip.duration > 0
    ? clip.duration
    : framesForPhrase.length / FRAME_RATE;
  var progress = Math.max(0, Math.min(clip.currentTime / duration, 0.999));
  var index = Math.min(
    framesForPhrase.length - 1,
    Math.floor(progress * framesForPhrase.length)
  );

  drawImageFrame(framesForPhrase[index]);
  window.__ARAARA_STATE__.frameCount += 1;
  window.__ARAARA_STATE__.activeLipsyncKey = config.key;
  window.__ARAARA_STATE__.currentLipsyncFrame = index;
  window.__ARAARA_STATE__.lastFrameTime = Math.round(performance.now());
  return true;
}

function drawFrame(index) {
  var frame = frames[index];
  if (!frame) {
    return;
  }

  drawImageFrame(frame);

  window.__ARAARA_STATE__.frameCount += 1;
  window.__ARAARA_STATE__.currentFrame = index;
  window.__ARAARA_STATE__.lastFrameTime = Math.round(performance.now());
}

function drawImageFrame(frame) {
  var width = CANVAS_SIZE * BASE_SCALE;
  var height = CANVAS_SIZE * BASE_SCALE;
  var x = (CANVAS_SIZE - width) / 2;
  var y = (CANVAS_SIZE - height) / 2 + Y_OFFSET;

  clearCanvas();
  context.drawImage(frame, x, y, width, height);
}

function clearCanvas() {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = "#000000";
  context.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
}

function resizeCanvas() {
  canvas.width = CANVAS_SIZE;
  canvas.height = CANVAS_SIZE;
}

function drawLoadingProgress(progress) {
  var trackWidth = 360;
  var trackHeight = 8;
  var x = (CANVAS_SIZE - trackWidth) / 2;
  var y = CANVAS_SIZE - 74;

  clearCanvas();
  context.fillStyle = "#1f2430";
  context.fillRect(x, y, trackWidth, trackHeight);
  context.fillStyle = "#ffffff";
  context.fillRect(x, y, trackWidth * Math.max(0, Math.min(progress, 1)), trackHeight);
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
    navigator.serviceWorker.register("sw.js").catch(function(error) {
      console.warn("[ARaARa] Service worker registration failed", error);
    });
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
