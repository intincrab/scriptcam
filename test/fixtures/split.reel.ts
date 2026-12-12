import { defineReel } from '../../src/index.ts';

// One take cut into two clips, with a title card between.
export default defineReel({
  fade: 300,
  clips: [{ take: './basic.take.ts', to: 1800 }, { title: 'Later', ms: 800 }, { take: './basic.take.ts', from: 2400 }],
});
