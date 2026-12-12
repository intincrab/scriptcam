import { defineReel } from '../../src/index.ts';

export default defineReel({
  clips: [
    { title: 'Three takes', sub: 'one video', ms: 1000 },
    { fade: 400 },
    // Up to its mark('end'): the tail after it is cut.
    { take: './basic.take.ts', to: 'end' },
    './tabs.take.ts',
    { fade: 300 },
    { side: [{ take: './windows.take.ts', label: 'Two windows' }, './tabs.take.ts'] },
  ],
});
