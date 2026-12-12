import type { CSSProperties } from 'react';
import { Img, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { sceneFrame, type Scene } from 'scriptcam/scene';

export interface ScriptcamClipProps {
  scene: Scene;
  /**
   * The URL of a captured frame, given its path in the take's out folder
   * (`frames/000123.jpg`). Default: `staticFile(file)`, for frames copied to
   * public/.
   */
  frameUrl?: (file: string) => string;
  /** Show the shortcut chips (Enter, ⌘K…). Default true. */
  chips?: boolean;
  style?: CSSProperties;
  className?: string;
}

const easeOut = (p: number) => 1 - (1 - p) ** 3;

/** The scene frame for the current composition frame, whatever the composition's fps. */
function useSceneIndex(scene: Scene): number {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return Math.min(scene.frames - 1, Math.max(0, Math.round((frame / fps) * scene.fps)));
}

/**
 * The app screen from a scriptcam take: its camera crop of the page, the
 * cursor, click ripples and shortcut chips, exactly as scriptcam's own video
 * shows them. It fills its parent at the page's aspect ratio, so put it in a
 * box of any size and frame it however you like. Time starts at the clip's
 * Sequence.
 */
export function ScriptcamClip(props: ScriptcamClipProps) {
  const { scene } = props;
  const f = sceneFrame(scene, useSceneIndex(scene));
  const { crop } = f;
  const url = props.frameUrl ?? staticFile;
  const vw = scene.viewport.width;
  const vh = scene.viewport.height;
  // The built-in look's window, in page px per output px: keeps the cursor and chips in proportion.
  const pagePerOut = crop.width / scene.window.width;

  return (
    <div
      className={props.className}
      style={{
        position: 'relative',
        overflow: 'hidden',
        aspectRatio: `${vw} / ${vh}`,
        containerType: 'size',
        ...props.style,
      }}
    >
      <Img
        src={url(scene.sources[f.source]!)}
        style={{
          position: 'absolute',
          // The crop fills the box: scale the page up by the zoom and move it into place.
          width: `${(vw / crop.width) * 100}%`,
          height: `${(vh / crop.height) * 100}%`,
          left: `${(-crop.x / crop.width) * 100}%`,
          top: `${(-crop.y / crop.height) * 100}%`,
          maxWidth: 'none',
        }}
      />
      <svg
        viewBox={`${crop.x} ${crop.y} ${crop.width} ${crop.height}`}
        preserveAspectRatio="none"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'visible' }}
      >
        {f.ripples.map((r, i) => (
          <circle
            key={i}
            cx={r.x}
            cy={r.y}
            r={10 + 24 * easeOut(r.progress)}
            fill={`rgba(255,255,255,${0.45 * (1 - r.progress)})`}
            stroke={`rgba(30,30,60,${0.35 * (1 - r.progress)})`}
            strokeWidth={1.5}
          />
        ))}
        {f.cursor ? (
          <path
            d={scene.cursorPath}
            transform={`translate(${f.cursor.x} ${f.cursor.y}) scale(${f.cursor.scale * pagePerOut})`}
            fill="#111"
            stroke="#fff"
            strokeWidth={1.4}
            strokeLinejoin="round"
            style={{ filter: 'drop-shadow(0 1px 1.5px rgba(0,0,0,0.35))' }}
          />
        ) : null}
      </svg>
      {f.chip && props.chips !== false ? <Chip text={f.chip.text} alpha={f.chip.alpha} scene={scene} /> : null}
    </div>
  );
}

function Chip(props: { text: string; alpha: number; scene: Scene }) {
  // Same size and place as scriptcam's own chip, relative to the page box (container query units).
  const h = ((props.scene.size.height * 0.05) / props.scene.window.height) * 100;
  return (
    <div
      style={{
        position: 'absolute',
        left: '50%',
        bottom: `${h * 0.6}cqh`,
        transform: 'translateX(-50%)',
        height: `${h}cqh`,
        padding: `0 ${h * 0.45}cqh`,
        borderRadius: `${h / 2}cqh`,
        display: 'flex',
        alignItems: 'center',
        background: 'rgba(24, 24, 32, 0.88)',
        boxShadow: `0 0 ${h * 0.4}cqh rgba(0,0,0,0.3)`,
        color: '#fff',
        font: `600 ${h * 0.46}cqh -apple-system, "SF Pro Text", "Segoe UI", system-ui, sans-serif`,
        whiteSpace: 'nowrap',
        opacity: props.alpha,
      }}
    >
      {props.text}
    </div>
  );
}

/** The step under way at the current frame, for captions: the latest step that has started. */
export function useScriptcamStep(scene: Scene): (Scene['steps'][number] & { sinceMs: number }) | undefined {
  const t = (useSceneIndex(scene) * 1000) / scene.fps;
  const step = scene.steps.findLast((s) => s.t <= t);
  return step ? { ...step, sinceMs: t - step.t } : undefined;
}
