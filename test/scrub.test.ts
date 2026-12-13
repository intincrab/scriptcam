import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scrubMessage } from '../src/scrub.ts';

test('app error messages lose emails, tokens, named secrets and query strings', () => {
  assert.equal(scrubMessage('Failed for ada@example.com at https://api.x.io/v1/u?token=abc123#f'), 'Failed for [email] at https://api.x.io/v1/u');
  assert.equal(
    scrubMessage('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.SflKxwRJSMeKKF2QT4fwpM'),
    'Authorization: Bearer [token]',
  );
  assert.equal(scrubMessage('{"password": "hunter2", "user": "bob"} api_key=sk_live_4f9a2c'), '{"password": [hidden], "user": "bob"} api_key=[hidden]');
  assert.equal(scrubMessage('id eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc done'), 'id [token] done');
  assert.equal(scrubMessage('key 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b rejected'), 'key [token] rejected');
});

test('ordinary errors read as they were', () => {
  for (const m of [
    "TypeError: Cannot read properties of undefined (reading 'map') at main.3f9a2c71.js:12:5",
    'chart data was undefined',
    'Session expired, code: 4012',
    'GET https://app.example.com/api/tasks 500',
  ]) assert.equal(scrubMessage(m), m);
});
