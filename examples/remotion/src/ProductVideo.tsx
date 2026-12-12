import { ScriptcamClip, useScriptcamStep } from '@scriptcam/remotion';
import { AbsoluteFill, interpolate, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import type { Scene } from 'scriptcam/scene';

/** Frames of title card before the take, and of end card after it. */
export const INTRO = 50;
export const OUTRO = 60;

const font = '"Inter", -apple-system, "SF Pro Display", "Segoe UI", system-ui, sans-serif';

export function ProductVideo(props: { scene: Scene | null }) {
  const { scene } = props;
  const { durationInFrames } = useVideoConfig();
  if (!scene) return null;
  const take = durationInFrames - INTRO - OUTRO;
  return (
    <AbsoluteFill style={{ background: 'radial-gradient(120% 120% at 20% 0%, #24305e 0%, #0d1024 60%)', fontFamily: font }}>
      <Sequence durationInFrames={INTRO + 10}>
        <Title kicker="Acme Tasks" title="Your week, in one list" />
      </Sequence>
      <Sequence from={INTRO} durationInFrames={take}>
        <Take scene={scene} />
      </Sequence>
      <Sequence from={INTRO + take - 10}>
        <Title kicker="acme.example" title="Try it free" />
      </Sequence>
    </AbsoluteFill>
  );
}

function Title(props: { kicker: string; title: string }) {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 200 } });
  const exit = interpolate(frame, [durationInFrames - 10, durationInFrames], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', opacity: Math.min(enter, exit) }}>
      <div style={{ transform: `translateY(${(1 - enter) * 40}px)`, textAlign: 'center' }}>
        <div style={{ color: '#9db0ff', fontSize: 34, fontWeight: 600, letterSpacing: 1 }}>{props.kicker}</div>
        <div style={{ color: '#fff', fontSize: 96, fontWeight: 750, letterSpacing: -2, marginTop: 8 }}>{props.title}</div>
      </div>
    </AbsoluteFill>
  );
}

function Take(props: { scene: Scene }) {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 18, stiffness: 90 } });
  const exit = interpolate(frame, [durationInFrames - 10, durationInFrames], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', opacity: exit }}>
      <div
        style={{
          width: 1440,
          borderRadius: 22,
          overflow: 'hidden',
          boxShadow: '0 40px 120px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.08)',
          transform: `translateY(${(1 - enter) * 120}px) scale(${0.92 + 0.08 * enter})`,
          marginTop: -60,
        }}
      >
        <ScriptcamClip scene={props.scene} frameUrl={(file) => staticFile(`take/${file}`)} />
      </div>
      <Caption scene={props.scene} />
    </AbsoluteFill>
  );
}

/** The current step as a caption under the window, fading in as each step starts. */
function Caption(props: { scene: Scene }) {
  const step = useScriptcamStep(props.scene);
  if (!step) return null;
  const fade = Math.min(1, step.sinceMs / 250);
  return (
    <div
      style={{
        position: 'absolute',
        bottom: 54,
        color: '#fff',
        fontSize: 38,
        fontWeight: 600,
        opacity: fade,
        transform: `translateY(${(1 - fade) * 10}px)`,
      }}
    >
      <span style={{ color: '#9db0ff', marginRight: 16 }}>{step.n}</span>
      {step.label}
    </div>
  );
}
