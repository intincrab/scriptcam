import type { Scene } from 'scriptcam/scene';

/**
 * Fetches a take's scene.json, for a Composition's calculateMetadata:
 * `durationInFrames` follows the take's length at the composition's fps.
 */
export async function loadScene(url: string, fps: number): Promise<{ scene: Scene; durationInFrames: number }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url}: ${res.status}`);
  const scene = (await res.json()) as Scene;
  return { scene, durationInFrames: Math.max(1, Math.round((scene.durationMs / 1000) * fps)) };
}
