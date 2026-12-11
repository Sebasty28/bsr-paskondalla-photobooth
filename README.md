# Paskondalla Photobooth

A one-page photobooth for phones, Android tablets and iPad. It takes three photos with a 3…2…1 countdown inside the Paskondalla frame. On computers and on iPads / tablets held sideways, the view zooms into each window in turn (1, 2, 3) while the camera is on, then zooms out to show the finished strip. Phones and upright tablets take the photos in the full-strip view. You can retake any single photo, then download the photostrip or share it to Instagram, Facebook, TikTok, X and other apps.

It's a static site (React + Vite + TypeScript + Tailwind) with no server and no accounts. Photos never leave the device.

## Run it

```bash
npm install
npm run dev          # http://localhost:5173 on this computer
```

**On a phone or tablet (same Wi-Fi).** Phones only allow the camera on `https://` pages, so start the dev server with a temporary certificate:

```bash
npm run dev:phone
```

Open the `https://192.168.x.x:5173` address it prints. The browser will warn about the certificate; choose *Advanced → Proceed*. That's expected for local testing only.

## Change the frame artwork

The design lives in [`design/`](design/). The app uses a processed copy:

| File | What it is |
|---|---|
| `public/frame.webp` | The frame with the three photo windows **transparent** |
| `src/frame.json` | The frame size and the exact position of each window |

**From Canva (or any SVG export)**

1. In the design, the photo windows must be **plain white rectangles**. Anything that should sit *on top of* a photo (stickers, the butterfly, the candy cane) must be above the windows in the layer order. Everything below the windows is cut away where the windows are.
2. Download the design as **SVG** and save it in `design/`.
3. Run:

   ```bash
   npm run frame -- design/paskondalla-frame.canva.svg
   ```

   This finds the windows, cuts them out, writes `public/frame.webp` at 1080 px wide and updates `src/frame.json`. It uses your installed Chrome or Edge to render; set `CHROME_PATH` if it can't find one.

   The frame keeps the design's own size and window shape.

   *Optional:* adding `--window-aspect 3:2` (for example `npm run frame -- design/<file>.svg --window-aspect 3:2`) widens the design so each window is 3:2. The wider page reveals more of the background, and side decorations move outward with the window edges. Nothing is stretched.
4. Open the site with `?debug` at the end of the URL, for example `http://localhost:5173/?debug`. Dashed outlines show where the app thinks the windows are; they should match the frame.

**From a PNG instead**

Export the frame as a PNG with the windows already transparent and put it in `public/`. Then edit `src/frame.json` by hand:
- `"src"`: the file name
- `width` / `height`: the PNG's size in pixels
- `slots`: `x`, `y`, `w`, `h` of each window, top to bottom, in those same pixels

## Settings

[`src/config.ts`](src/config.ts) holds the settings you might want to change:
- Countdown length and the pause between shots.
- Output JPEG width, quality and file name.

## Deploy

The site is hosted on **GitHub Pages**: **https://sebasty28.github.io/bsr-paskondalla-photobooth/**

It deploys itself. Every push to `main` runs [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml), which builds the site and publishes it in about a minute. You can follow each deploy in the repository's **Actions** tab, and **Run workflow** there redeploys without a new commit.

To check a production build locally first:

```bash
npm run build        # outputs dist/
npm run preview      # serves dist/ at http://localhost:4173
```

`dist/` also works on any other static host (Cloudflare Pages, Vercel…), including from a sub-folder. The site **must be served over HTTPS**, or the camera won't open.

## How saving and sharing work on phones

- **Share** opens the phone's own share menu with the photostrip. Instagram (Story/Post), Facebook, TikTok, X, Messenger and the rest appear there if they're installed. Websites can't post to those apps directly; this menu is the only way.
- The Share button is hidden where the browser can't share files (for example, most desktop browsers). **Download** always works.
- **iPhone / iPad:**
  - Download saves to the *Files* app.
  - To put the strip in *Photos*, tap **Share → Save Image**, or long-press the finished strip.
- **Opened from Instagram / Facebook / TikTok?** Those in-app browsers often block the camera and downloads. The page shows a banner telling people to open it in Safari or Chrome; on Android there's a one-tap link.
- If the camera is blocked or missing, people can fill the strip with **Choose from gallery** instead.
  - Drag a gallery photo inside its window to move it. Pinch, or use the mouse wheel, to zoom.
  - Tap a gallery photo to open it in a close-up with a zoom slider, Reset, Replace and Done.
  - The finished strip uses that framing.
- **Retake all** opens the camera on photo 1 and re-shoots all three when you tap Start. Cancelling first loses nothing. **1 / 2 / 3** retake a single photo.

## Camera filters

While the camera is on, **Filters** opens a sheet with Reindeer (antlers and red nose), Red nose, Santa hat, Star eyes, Tree hat and Snow. The chosen filter shows on the live camera and is painted onto each photo exactly as it looked.

- **Face tracking** uses Google MediaPipe's face detector, which runs entirely on the phone, so photos never leave the device. It follows several faces at once, up to about 2 m from the camera.
- **Downloads:** the tracker is about 15 MB and downloads only the first time someone picks a face filter. It's served from this site: the model is in `public/mediapipe/`, and the engine is copied from `node_modules` at build time (see `vite.config.ts`). Snow needs no download.
- **Adding or changing filters:** see `src/lib/filters.ts`. Each filter is a short drawing function, sized from the distance between the eyes.

## Project map

```
src/
  App.tsx               layout: fits the strip + controls on any screen, no scrolling
  config.ts             settings (frame, timing, output)
  frame.json            frame size + window positions (generated by `npm run frame`)
  components/
    PhotoStrip.tsx      the strip: photos, live camera + filter, countdown, frame overlay
    Controls.tsx        buttons for each step (same height in every state)
    FilterSheet.tsx     the filter picker
    Toast.tsx, InAppBanner.tsx, RotateHint.tsx
  hooks/
    useBooth.ts         the booth flow: shoot, retake, gallery, filters, download, share
    useCamera.ts        camera start/stop/flip and error handling
    useStripLayout.ts   sizes the strip and buttons to the screen, camera close-up
  lib/
    image.ts            cropping photos and building the final JPEG
    filters.ts          the camera filters and their artwork
    faceTracker.ts      on-device face detection (loaded on first use)
    device.ts           iOS / Android / in-app browser detection
scripts/
  prepare-frame.mjs     turns the design SVG into frame.webp + frame.json
```
