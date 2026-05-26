# ARaARa - AR companion for Meta Ray-Ban Display

<p align="center">
  <img src="assets/araara.gif" alt="ARaARa animated preview" width="320" />
</p>

## Usage

Use directional input to get endearing phrases.

Scan the QR code to add to Meta AI app:

<img src="assets/qr-publish.png" alt="ARaARa web app QR code" width="240" />

Manual setup:

1. Open the Meta AI app.
2. Go to Devices > Display Glasses settings.
3. Open App connections > Web apps.
4. Add a web app named `ARaARa`.
5. Use `https://araara.vercel.app` as the URL.

### Local Development

Install dependencies if needed:

```powershell
npm install
```

Run the local server:

```powershell
npm start
```

Open:

```text
http://127.0.0.1:3000
```

Run local checks:

```powershell
npm run check
```

Render-check the app in a headless browser:

```powershell
node scripts\render-check.mjs http://127.0.0.1:3000 600x600
```

### Regenerate Character Frames

The deployed app does not load `assets/waifu.vrm`, Three.js, or three-vrm. Those files and npm packages are only used by the capture pipeline to bake new PNG frames.

Regenerate idle frames:

```powershell
npm run capture:idle
```

Regenerate phrase-specific lipsync frames:

```powershell
npm run capture:lipsync
```

## Project Structure

```text
.
|-- vercel.json                # Vercel deployment config
|-- manifest.webmanifest       # web app manifest
|-- src/
|   |-- index.html             # 600x600 app shell
|   |-- styles.css             # black fullscreen canvas styling
|   |-- app.js                 # 2D canvas runtime, preload logic, D-pad audio/lipsync
|   |-- sw.js                  # service worker cache for runtime assets
|   `-- server.js              # static server for local use and Vercel
|-- assets/
|   |-- favicon.png            # face crop app icon
|   |-- qr-publish.png         # Meta deep-link QR code for production
|   |-- waifu.vrm              # source character model for regeneration only
|   |-- audio/                 # D-pad voice clips
|   |-- idle/                  # baked idle animation frames
|   `-- lipsync/               # baked phrase-specific lipsync frames
|-- scripts/
|   |-- capture-idle-frames.mjs # VRM-to-PNG frame capture pipeline
|   |-- render-check.mjs        # headless browser render verification
|   |-- smoke-check.mjs         # static project checks
|   `-- server.mjs              # alternate local static server
```

## Deployment

Deploy production to Vercel:

```powershell
vercel --yes --prod
```

Point the stable production URL at the new deployment:

```powershell
vercel alias set <deployment-url> araara.vercel.app
```

The Vercel bundle excludes `node_modules/`, any leftover `vendor/` files, `assets/waifu.vrm`, local QR images, and `.tmp/`; the glasses runtime receives only the static app and baked runtime assets.
