# @scriptcam/remotion

Real app footage for Remotion compositions. `<ScriptcamClip>` plays a scriptcam take, the actual app with its camera zooms, smoothed cursor, click ripples and shortcut chips, inside any composition. Your composition decides everything around it: titles, captions, backgrounds, transitions.

```tsx
import { loadScene, ScriptcamClip, useScriptcamStep } from '@scriptcam/remotion';

<Composition
  id="ProductVideo"
  component={ProductVideo}
  fps={30}
  width={1920}
  height={1080}
  calculateMetadata={async () => {
    const { scene, durationInFrames } = await loadScene(staticFile('take/scene.json'), 30);
    return { props: { scene }, durationInFrames };
  }}
/>;

// Inside ProductVideo:
<div style={{ width: 1440, borderRadius: 22, overflow: 'hidden' }}>
  <ScriptcamClip scene={scene} frameUrl={(file) => staticFile(`take/${file}`)} />
</div>;
```

- **`ScriptcamClip`** fills its parent's width at the page's aspect ratio. It follows the composition's fps, so a 60 fps take plays correctly in a 30 fps composition. Time starts at its `Sequence`. `chips={false}` hides the shortcut chips.
- **`useScriptcamStep(scene)`** returns the step under way (`n`, `label`, `t`, `sinceMs`), for captions.
- **`loadScene(url, fps)`** fetches a take's `scene.json` and gives the matching `durationInFrames`.

Record a take with `scriptcam record`, then copy its `scene.json` and `frames/` into your project's `public/` folder. The component reads only those; it needs no other scriptcam code at render time.

See [`examples/remotion`](../../examples/remotion) for a complete video with a title card, captions and an end card.

Not published to npm yet; the source is TypeScript, which Remotion's bundler compiles.
