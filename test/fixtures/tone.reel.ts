import { defineReel } from '../../src/index.ts';

export default defineReel({
  fade: 200,
  clips: [{ title: 'Inviting people', ms: 1000 }, { take: './tone.take.ts', from: 'Invite' }],
});
