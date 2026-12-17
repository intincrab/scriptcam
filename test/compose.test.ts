import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { chipText, wrapText } from '../src/compose.ts';

test('shortcut chips use the usual key symbols', () => {
  assert.equal(chipText('Meta+Shift+K'), '⌘ ⇧ K');
  assert.equal(chipText('Control+Alt+Delete'), '⌃ ⌥ Delete');
  assert.equal(chipText('Enter'), '↵ Enter');
  assert.equal(chipText('Escape'), 'Esc');
  assert.equal(chipText('ArrowUp'), '↑');
  assert.equal(chipText(' '), 'Space');
  assert.equal(chipText('a'), 'A', 'single letters are capitalised');
  assert.equal(chipText('F5'), 'F5');
});

test('a plus as the key itself is not a separator', () => {
  assert.equal(chipText('Meta++'), '⌘ +');
  assert.equal(chipText('+'), '+');
});

const ctx = () => {
  const c = createCanvas(10, 10).getContext('2d');
  c.font = '16px sans-serif';
  return c;
};

test('text wraps at the width without breaking words', () => {
  const c = ctx();
  const text = 'Counts every person who joined this week across all teams';
  const max = c.measureText('Counts every person').width + 1;
  const lines = wrapText(c, text, max);
  assert.ok(lines.length > 1);
  assert.equal(lines.join(' '), text, 'no words lost or split');
  for (const line of lines) {
    if (line.includes(' ')) assert.ok(c.measureText(line).width <= max, `"${line}" fits`);
  }
});

test('a word wider than the line gets a line of its own', () => {
  const c = ctx();
  assert.deepEqual(wrapText(c, 'a supercalifragilistic b', c.measureText('a b').width), ['a', 'supercalifragilistic', 'b']);
});

test('extra spaces collapse, and empty text is one empty line', () => {
  const c = ctx();
  assert.deepEqual(wrapText(c, '  two   words ', 1000), ['two words']);
  assert.deepEqual(wrapText(c, '', 1000), ['']);
  assert.deepEqual(wrapText(c, '   ', 1000), ['']);
});
