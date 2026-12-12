# fframes example

A product video around a scriptcam take, written in Rust with [fframes](https://github.com/dmtrKovalenko/fframes): a title card, the take in a floating window with captions from its steps, and an end card, over a halftone picture of Ladakh from [`../backgrounds`](../backgrounds) (`--background` picks another).

There is no adapter to install. `src/scene.rs` reads a take's `scene.json` the way scriptcam's own `sceneFrame` does, and `src/lib.rs` draws each frame: the page image the scene names for that frame, cropped to the camera with a nested `<svg viewBox>`, then the cursor, click ripples and shortcut chips.

```bash
# in the scriptcam folder: film the demo take into out/tasks
node src/cli.ts record examples/tasks.take.ts

# here
cargo run --release -- frame 2.2s,9.6s,28.1s   # stills in frames/
cargo run --release -- render                  # out.mp4
cargo run --release -- render --take path/to/out/your-take --title "Your app" --tagline "What it does"
```

The first build downloads prebuilt Skia and FFmpeg (under a minute); after that a render of the 36 s demo takes about 4 s on an M-series Mac. fframes needs `brew install pkg-config ffmpeg x264 nasm` on macOS; see its README for Linux.

The take keeps its own frame rate: a 60 fps take in this 30 fps video shows every other frame.

`media/DMSans-Medium.ttf` is DM Sans (SIL Open Font License 1.1), as `cargo fframes new` ships it.
