# HyperFrames example

The demo take inside a HyperFrames video: a title card, the take rising into a floating window, and an end card.

```bash
npm run take      # films ../tasks.take.ts, then writes compositions/tasks.html and assets/tasks.mp4
npm run check     # HyperFrames' lint, runtime and layout checks
npm run render    # → renders/product-video.mp4
```

`scriptcam hyperframes <take> <project>` writes the take as a HyperFrames scene: `assets/<name>.mp4` is the whole page on the output clock (idle stretches already sped up), and `compositions/<name>.html` plays it with the camera, cursor, click ripples and shortcut chips as tweens on a paused GSAP timeline, so HyperFrames can seek any frame. `index.html` mounts it with one host element and frames it however it likes. The root's `data-duration` here assumes the demo's 32.1 s take; change it with the take.
