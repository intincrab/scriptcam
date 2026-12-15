export type Take = {
  id: string;
  name: string;
  does: string;
  seconds: number;
  file: string;
};

export type TakeGroup = { title: string; takes: Take[] };

// Real scriptcam takes from the launch film, each filmed by its own .take.ts.
export const groups: TakeGroup[] = [
  {
    title: 'Apps',
    takes: [
      { id: 'excalidraw', name: 'Excalidraw', does: 'two boxes, one arrow', seconds: 14.8, file: 'excalidraw.take.ts' },
      { id: 'plausible', name: 'Plausible', does: 'its numbers blurred', seconds: 5.3, file: 'blur.take.ts' },
      { id: 'tldraw', name: 'tldraw', does: 'a circle and a square', seconds: 5.1, file: 'tldraw.take.ts' },
      { id: 'stripe', name: 'Stripe', does: 'the docs', seconds: 3.5, file: 'stripe.take.ts' },
      { id: 'osm', name: 'OpenStreetMap', does: 'pan, then zoom', seconds: 4.7, file: 'osm.take.ts' },
    ],
  },
  {
    title: 'Reading',
    takes: [
      { id: 'hn', name: 'Hacker News', does: 'front page, then Show HN', seconds: 4.7, file: 'hn.take.ts' },
      { id: 'wiki', name: 'Wikipedia', does: 'search “Video tape”', seconds: 4.8, file: 'wiki.take.ts' },
      { id: 'mdn', name: 'MDN', does: 'the <video> element', seconds: 4.6, file: 'mdn.take.ts' },
    ],
  },
  {
    title: 'Code',
    takes: [
      { id: 'github', name: 'GitHub', does: 'the Playwright repo', seconds: 4.1, file: 'github.take.ts' },
      { id: 'react', name: 'React', does: 'the home page', seconds: 4.0, file: 'react.take.ts' },
      { id: 'tailwind', name: 'Tailwind', does: 'the home page', seconds: 5.0, file: 'tailwind.take.ts' },
    ],
  },
];

export const allTakes = groups.flatMap((g) => g.takes);

export function formatSeconds(s: number) {
  const whole = Math.round(s);
  return `0:${String(whole).padStart(2, '0')}`;
}
