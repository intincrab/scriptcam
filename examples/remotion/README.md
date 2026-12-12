# Remotion example

A finished product video, built around the demo take: a title card, the take in a floating window with a caption for every step, and an end card.

```bash
npm install
npm run take      # films ../tasks.take.ts into public/take (needs ffmpeg)
npm run render    # → out/product-video.mp4
npm run studio    # or edit it live
```

`src/ProductVideo.tsx` is the composition; everything scriptcam-specific is the `<ScriptcamClip>` and `useScriptcamStep` from `@scriptcam/remotion`. Both packages come from this repo through `file:` dependencies, so `remotion.config.ts` turns off symlink resolution to keep one copy of React.
