// What each layer of the drawing shows when it is opened: real files from one take of the
// Excalidraw example, recorded with three say() lines and --walkthrough. The text files are
// excerpts; the video, the step sheet and the walkthrough are served whole from public/layers.

export type LayerFile =
  | { kind: 'code'; meta: string; text: string }
  | { kind: 'image' | 'video' | 'page'; meta: string; src: string; poster?: string };

export const layerFiles: Record<string, LayerFile> = {
  'video.mp4': {
    kind: 'video',
    meta: '18.9 s · 1920×1080 at 60 fps · 756 KB',
    src: '/layers/video.mp4#t=3',
    poster: '/layers/video.jpg',
  },
  'steps/sheet.jpg': { kind: 'image', meta: '32 steps · 565 KB', src: '/layers/sheet.jpg' },
  'steps.json': {
    kind: 'code',
    meta: 'step 1 of 32 · 451 KB',
    text: '{\n  "n": 1,\n  "t": 2916.8,\n  "at": 3267,\n  "mark": "Draw two boxes",\n  "kind": "click",\n  "label": "Click \\"svg\\"",\n  "selector": "[data-testid=\\"toolbar-rectangle\\"] > div > svg",\n  "box": { "x": 512, "y": 30, "width": 16, "height": 16 },\n  "outT": 3267,\n  "still": "steps/01.jpg",\n  "crop": "steps/01-crop.png"\n}',
  },
  'track.json': {
    kind: 'code',
    meta: '2 of 38 events · 27 KB',
    text: '[\n  {\n    "kind": "mark",\n    "t": 826.1,\n    "label": "Draw two boxes"\n  },\n  {\n    "kind": "say",\n    "t": 2880.1,\n    "end": 4597.1,\n    "text": "First, two boxes.",\n    "file": "voice/de8bd0b6ce445f31.wav"\n  }\n]',
  },
  'captions.srt': {
    kind: 'code',
    meta: '3 lines · 159 bytes',
    text: '1\n00:00:02,880 --> 00:00:04,597\nFirst, two boxes.\n\n2\n00:00:09,509 --> 00:00:10,669\nAn arrow joins them.\n\n3\n00:00:13,343 --> 00:00:14,575\nThen a label on each.',
  },
  'walkthrough.html': { kind: 'page', meta: 'click through · 179 KB', src: '/layers/walkthrough.html' },
};
