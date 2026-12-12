import { loadScene } from '@scriptcam/remotion';
import { Composition, staticFile } from 'remotion';
import type { Scene } from 'scriptcam/scene';
import { INTRO, OUTRO, ProductVideo } from './ProductVideo.tsx';

const FPS = 30;

export function Root() {
  return (
    <Composition
      id="ProductVideo"
      component={ProductVideo}
      fps={FPS}
      width={1920}
      height={1080}
      durationInFrames={1}
      defaultProps={{ scene: null as Scene | null }}
      // The take's length decides the video's: intro + take + outro.
      calculateMetadata={async () => {
        const { scene, durationInFrames } = await loadScene(staticFile('take/scene.json'), FPS);
        return { props: { scene }, durationInFrames: INTRO + durationInFrames + OUTRO };
      }}
    />
  );
}
