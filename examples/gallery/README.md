# Gallery

Takes of public open-source web apps, filmed against the live sites with no login. Each script is under 45 lines; the stills are frames of scriptcam's finished video.

| App | Script | What it does | Real time → video |
| --- | --- | --- | --- |
| [Excalidraw](https://excalidraw.com) | [`excalidraw.take.ts`](excalidraw.take.ts) | Draws two boxes, connects them, labels them | 12.3 s → 12.3 s |
| [Squoosh](https://squoosh.app) | [`squoosh.take.ts`](squoosh.take.ts) | Opens a sample photo, switches to WebP, lowers the quality, drags the compare slider | 15.6 s → 13.7 s |
| [Hoppscotch](https://hoppscotch.io) | [`hoppscotch.take.ts`](hoppscotch.take.ts) | Sends a GET to the GitHub API and scrolls the response | 25.3 s → 13.0 s |
| [Plausible](https://plausible.io/plausible.io) (live demo) | [`plausible.take.ts`](plausible.take.ts) | Switches to the last 7 days, filters by a source, scrolls to the map | 11.4 s → 8.6 s |

The video is shorter than real time where the page sat waiting (Hoppscotch's first load, Squoosh encoding), because scriptcam speeds up idle stretches. Each take sets `look.background` to one of the halftone pictures in [`../backgrounds`](../backgrounds).

![Excalidraw](stills/excalidraw.jpg)
![Squoosh](stills/squoosh.jpg)
![Hoppscotch](stills/hoppscotch.jpg)
![Plausible](stills/plausible.jpg)

## Film them

```bash
for take in examples/gallery/*.take.ts; do
  node src/cli.ts record "$take" --out "out/gallery/$(basename "$take" .take.ts)"
done
```

These are live sites, so a redesign can break a script; they last ran on 2026-12-13. The step checks report what the sites themselves log: Excalidraw's console errors on load and a 429 from Hoppscotch's error reporting show up as issues, which is the checks working, not the take failing.
