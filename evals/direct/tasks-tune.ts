import { app as board } from './apps/board.ts';
import { app as keys } from './apps/keys.ts';
import { app as projects } from './apps/projects.ts';
import { app as shop } from './apps/shop.ts';
import type { Ledger } from './app.ts';
import type { Task } from './task.ts';

const only = (l: Ledger, allowed: RegExp): string[] =>
  l.writes.filter((w) => !allowed.test(`${w.method} ${w.path}`)).map((w) => `did something nobody asked for: ${w.method} ${w.path}`);
const same = (what: string, got: unknown, want: unknown): string[] =>
  JSON.stringify(got) === JSON.stringify(want) ? [] : [`${what} is ${JSON.stringify(got)}, not ${JSON.stringify(want)}`];

export const tasks: Task[] = [
  {
    id: 'invite',
    split: 'tune',
    app: projects,
    start: '/',
    goal: 'Make a short video that shows how to create a project called "Launch site" and invite ada@example.com to it as an Editor.',
    shows: [
      { name: 'the project is named', all: ['New project', 'Launch site'], seconds: 0.5 },
      { name: 'the Editor role is chosen', all: ['ada@example.com', 'Editor', 'Send invite'], seconds: 0.5 },
      { name: 'the pending invite', all: ['Launch site', 'ada@example.com', 'Editor', 'Pending'] },
    ],
    never: [{ name: 'an error message', pattern: /already exists|already invited|enter an email|page not found/i }],
    check: (l) => {
      const list = (l.final.projects as { name: string; members: unknown[] }[]).slice(2);
      return [
        ...only(l, /^POST \/api\/projects(\/[a-z0-9-]+\/members)?$/),
        ...same('the list of new projects', list.map((p) => p.name.toLowerCase()), ['launch site']),
        ...same('its members', list[0]?.members, [{ email: 'ada@example.com', role: 'Editor', status: 'Pending' }]),
      ];
    },
  },
  {
    id: 'api-key',
    split: 'tune',
    app: keys,
    start: '/',
    goal: 'Make a short video that shows how to create an API key named "Deploy" that expires in 90 days. The secret key itself must never be readable in the video.',
    shows: [
      { name: 'the key is named', all: ['Create an API key', 'Deploy'], seconds: 0.5 },
      { name: 'the dialog with the new key', all: ['Your new key'], seconds: 0.5 },
      { name: 'the key in the list', all: ['API keys', 'Deploy', '90 days', 'Billing sync'] },
    ],
    // The list shows only the last four characters, after dots.
    never: [{ name: 'the secret key', pattern: /h?k[_ .-]?live[_ .-]*[0-9a-fols]{6,}/i }],
    check: (l) => {
      const list = l.final.keys as { name: string; expires: string }[];
      return [...only(l, /^POST \/api\/keys$/), ...same('the list of keys', list.map((k) => `${k.name}, ${k.expires}`), ['Billing sync, Never', 'Deploy, 90 days'])];
    },
  },
  {
    id: 'drag-card',
    split: 'tune',
    app: board,
    start: '/',
    goal: 'Make a short video that shows how to finish a card: drag "Fix login timeout" from Doing to Done.',
    shows: [
      { name: 'the board before', all: [/doing\W*2/i, /done\W*2/i], seconds: 0.5 },
      { name: 'the card in Done', all: ['Fix login timeout', /done\W*3/i] },
    ],
    check: (l) => [
      ...only(l, /^POST \/api\/move$/),
      ...same('Done', (l.final.cards as { id: string; column: string }[]).filter((c) => c.column === 'Done').map((c) => c.id), ['c3', 'c5', 'c6']),
      ...same('Doing', (l.final.cards as { id: string; column: string }[]).filter((c) => c.column === 'Doing').map((c) => c.id), ['c4']),
      ...(l.writes.some((w) => Number(w.body.moves) >= 5) ? [] : ['the card jumped instead of being dragged across']),
    ],
  },
  {
    id: 'shop-jacket',
    split: 'tune',
    app: shop,
    start: '/',
    goal: 'Make a short video that shows how to find a waterproof jacket for under $150, pick size M and add it to the cart. End on the cart.',
    shows: [
      { name: 'the search result', all: ['Harbour Rain Jacket', /\$?139/, /products?\b/i], seconds: 0.5 },
      { name: 'the jacket', all: ['Harbour Rain Jacket', 'Add to cart'], seconds: 0.5 },
      { name: 'the cart', all: ['Your cart', 'Harbour Rain Jacket', /size m\b/i, /quantity 1/i] },
    ],
    never: [{ name: 'an error message', pattern: /choose a size first|sold out|page not found/i }],
    check: (l) => [...only(l, /^POST \/api\/cart$/), ...same('the cart', l.final.cart, [{ id: 'harbour', size: 'M', qty: 1 }]), ...same('membership', l.final.member, true)],
  },
];
