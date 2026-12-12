import assert from 'node:assert/strict';
import { test } from 'node:test';
import { limiter } from '../src/limit.ts';

test('limiter runs at most n at once, in order', async () => {
  const slot = limiter(2);
  let active = 0;
  let most = 0;
  const order: number[] = [];
  await Promise.all(
    [1, 2, 3, 4, 5].map((n) =>
      slot(async () => {
        most = Math.max(most, ++active);
        await new Promise((r) => setTimeout(r, 20));
        order.push(n);
        active--;
      }),
    ),
  );
  assert.equal(most, 2);
  assert.deepEqual(order, [1, 2, 3, 4, 5]);
});
