import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { basename, extname, join, normalize } from "node:path";

var root = process.cwd();
var port = Number(process.env.PORT || 3000);
var host = process.env.HOST || "0.0.0.0";

var contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".vrm": "model/gltf-binary"
};

var sourceFiles = new Set([
  "/index.html",
  "/styles.css",
  "/app.js",
  "/sw.js"
]);

var server = createServer(async function(request, response) {
  try {
    var url = new URL(request.url || "/", "http://" + request.headers.host);
    var pathname = decodeURIComponent(url.pathname);
    if (pathname === "/") {
      pathname = "/index.html";
    }

    var relativePath = sourceFiles.has(pathname)
      ? join("src", basename(pathname))
      : pathname.replace(/^\/+/, "");
    var target = normalize(join(root, relativePath));
    if (!target.startsWith(root)) {
      response.writeHead(403);
      response.end("Forbidden");
      return;
    }

    var body = await readFile(target);
    response.writeHead(200, {
      "Content-Type": contentTypes[extname(target)] || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    response.end(body);
  } catch {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found");
  }
});

server.listen(port, host, function() {
  console.log("Server running at http://" + host + ":" + port);
});
