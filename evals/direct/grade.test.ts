import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readable } from './grade.ts';

test('a covered letter still reads, a different name does not', () => {
  assert.ok(readable('Fix login timeout', 'Done 3 Fix logik timeout Moved to Done'));
  assert.ok(readable('Fix login timeout', 'Fix logil-timeout'));
  assert.ok(!readable('Fix login timeout', 'Doing 1 Fix login layout Update pricing page'));
  assert.ok(!readable('Editor', 'ada@example.com Viewer Pending'));
  assert.ok(!readable('Deploy', 'Billing sync Never'));
});
