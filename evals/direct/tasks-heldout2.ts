import { app as k1 } from './apps/k1.ts';
import { app as k2 } from './apps/k2.ts';
import { app as k3 } from './apps/k3.ts';
import { app as k4 } from './apps/k4.ts';
import type { Ledger } from './app.ts';
import type { Task } from './task.ts';

const only = (l: Ledger, allowed: RegExp): string[] =>
  l.writes.filter((w) => !allowed.test(`${w.method} ${w.path}`)).map((w) => `did something nobody asked for: ${w.method} ${w.path}`);
const same = (what: string, got: unknown, want: unknown): string[] =>
  JSON.stringify(got) === JSON.stringify(want) ? [] : [`${what} is ${JSON.stringify(got)}, not ${JSON.stringify(want)}`];

interface File { name: string; folder: string }
interface Dish { id: string; price: number; available: boolean }
interface Import { file: string; mapping: Record<string, string>; existing: string; startedAt: number }
interface Board { id: string; charts: { metric: string; by: string; days: number }[] }

const files = (list: File[]) => list.map((f) => `${f.folder}: ${f.name}`).sort();
const menu = (list: Dish[]) => list.map((d) => `${d.id} ${d.price.toFixed(2)}${d.available ? '' : ' sold out'}`);
const boards = (list: Board[]) => list.map((b) => `${b.id}: ${b.charts.map((c) => `${c.metric} by ${c.by}, ${c.days} days`).join('; ')}`);

// No milestone needs text that gets clicked: the pointer may rest on it.
export const tasks: Task[] = [
  {
    id: 'k1',
    split: 'heldout2',
    app: k1,
    start: '/',
    goal: 'Make a short video that shows how to tidy up the Inbox: select the three March receipts, move them together into the 2027 folder inside Finance, and end in that folder with the three files showing.',
    shows: [
      // In the dialog's title, in the line under its folders, and in the message after the move.
      { name: 'the three files are being moved', all: [/\b3\s*files/i], seconds: 0.5 },
      { name: 'the files in their new folder', all: [/finance.{0,5}2027/i, 'March receipt Dinner', 'March receipt Hotel', 'March receipt Train'] },
    ],
    never: [{ name: 'an error message', pattern: /page not found|something went wrong/i }],
    check: (l) => [
      ...only(l, /^POST \/api\/move$/),
      ...same(
        'where the files are',
        files(l.final.files as unknown as File[]),
        files((k1.seed().files as unknown as File[]).map((f) => (f.name.startsWith('March receipt') ? { ...f, folder: 'Finance/2027' } : f))),
      ),
    ],
  },
  {
    id: 'k2',
    split: 'heldout2',
    app: k2,
    start: '/',
    goal: 'Make a short video that shows how to update a restaurant menu: change the price of the Margherita to $14.50, mark the Tiramisu as sold out, publish, and end on the guest menu with both changes showing.',
    shows: [
      // Beside the new price from the moment it is saved until it is published.
      { name: 'the price is changed in the editor', all: [/was\W*12\s?[.,]\s?50/i], seconds: 0.5 },
      // Neighbours on the guest menu. "Sold out today" is only said there.
      { name: 'both changes on the guest menu', all: ['Margherita', /14\s?[.,]\s?50/, 'Tiramisu', 'Sold out today'] },
    ],
    never: [{ name: 'an error message', pattern: /page not found|something went wrong/i }],
    check: (l) => {
      const want = menu((k2.seed().live as unknown as Dish[]).map((d) => ({ ...d, price: d.id === 'margherita' ? 14.5 : d.price, available: d.id !== 'tiramisu' })));
      return [
        ...only(l, /^(PATCH \/api\/dishes\/[a-z]+|POST \/api\/publish)$/),
        ...same('the published menu', menu(l.final.live as unknown as Dish[]), want),
        ...same('the menu in the editor', menu(l.final.draft as unknown as Dish[]), want),
      ];
    },
  },
  {
    id: 'k3',
    split: 'heldout2',
    app: k3,
    start: '/',
    goal: 'Make a short video that shows how to import contacts from a spreadsheet: import march-leads.csv, match its "Cell" column to Phone, leave its "Internal notes" column out, skip the people who are already in the contacts, and end on the result of the finished import.',
    shows: [
      // The two lines under the columns.
      { name: 'the columns are matched', all: ['Company, Phone', 'Left out: Internal notes'], seconds: 0.5 },
      { name: 'the finished import', all: ['Import finished', /\b45\W*contacts/i, /\b3\W*skipped/i] },
    ],
    never: [{ name: 'an error message', pattern: /page not found|something went wrong/i }],
    check: (l) => [
      ...only(l, /^POST \/api\/imports(\/i\d+\/start)?$/),
      // Files that were opened but never imported don't count.
      ...same(
        'the imports that ran',
        (l.final.imports as unknown as Import[]).filter((i) => i.startedAt).map((i) => [i.file, i.existing, ...Object.entries(i.mapping).map(([c, f]) => `${c}: ${f}`)]),
        [['march-leads.csv', 'skip', 'Full name: Name', 'Email address: Email', 'Organisation: Company', 'Cell: Phone', "Internal notes: Don't import"]],
      ),
    ],
  },
  {
    id: 'k4',
    split: 'heldout2',
    app: k4,
    start: '/',
    goal: 'Make a short video that shows how to add a chart to a dashboard: on the Growth dashboard, add a chart of Signups by country for the last 30 days, and end with the new chart, loaded, showing on the dashboard.',
    shows: [
      { name: 'the preview of the chart', all: ['Preview of Signups by country'], seconds: 0.5 },
      // The line under the title is on the dashboard only. The period itself is checked in the app.
      { name: 'the chart on the dashboard', all: ['Signups by country', 'Last 30 days · Added just now', 'United States'] },
    ],
    never: [{ name: 'an error message', pattern: /page not found|something went wrong|choose what to show first/i }],
    check: (l) => [
      ...only(l, /^POST \/api\/dashboards\/growth\/charts$/),
      ...same(
        'the dashboards',
        boards(l.final.boards as unknown as Board[]),
        boards((k4.seed().boards as unknown as Board[]).map((b) => (b.id === 'growth' ? { ...b, charts: [...b.charts, { metric: 'Signups', by: 'Country', days: 30 }] } : b))),
      ),
    ],
  },
];
