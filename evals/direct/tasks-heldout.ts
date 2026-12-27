import { app as h1 } from './apps/h1.ts';
import { app as h2 } from './apps/h2.ts';
import { app as h3 } from './apps/h3.ts';
import { app as h4 } from './apps/h4.ts';
import type { Ledger } from './app.ts';
import type { Task } from './task.ts';

const only = (l: Ledger, allowed: RegExp): string[] =>
  l.writes.filter((w) => !allowed.test(`${w.method} ${w.path}`)).map((w) => `did something nobody asked for: ${w.method} ${w.path}`);
const same = (what: string, got: unknown, want: unknown): string[] =>
  JSON.stringify(got) === JSON.stringify(want) ? [] : [`${what} is ${JSON.stringify(got)}, not ${JSON.stringify(want)}`];

interface Entry { kind: string; text: string; mentions: string[] }
interface Ticket { id: string; priority: string; entries: Entry[] }
interface Flag { key: string; envs: Record<string, { on: boolean; percent: number }> }

export const tasks: Task[] = [
  {
    id: 'h1',
    split: 'heldout',
    app: h1,
    start: '/',
    goal: 'Make a short video that shows how to book a 30-minute demo: take the first free afternoon time on Thursday, March 18, and book it for Ada Park, ada@example.com.',
    shows: [
      { name: 'the free times that day', all: ['Thursday, March 18', 'Afternoon'], seconds: 0.5 },
      { name: 'the details are filled in', all: ['Your details', 'Ada Park', 'ada@example.com'], seconds: 0.5 },
      { name: 'the booking', all: ["You're booked", '30 min', 'Thursday, March 18', '2:30 PM'] },
    ],
    never: [{ name: 'an error message', pattern: /just taken|page not found|something went wrong/i }],
    check: (l) => [
      ...only(l, /^POST \/api\/bookings$/),
      ...same('the bookings', (l.final.bookings as { minutes: number; date: string; time: string; name: string; email: string }[]).map((b) => `${b.minutes} min, ${b.date}, ${b.time}, ${b.name}, ${b.email}`.toLowerCase()), ['30 min, 2027-03-18, 2:30 pm, ada park, ada@example.com']),
    ],
  },
  {
    id: 'h2',
    split: 'heldout',
    app: h2,
    start: '/',
    goal: 'Make a short video that shows how to chase a late payment: filter the invoices to the overdue ones, open the one with the largest amount and send its customer a reminder.',
    shows: [
      { name: 'the overdue invoices', all: ['Overdue', /\b16 invoices/i], seconds: 0.5 },
      { name: 'the largest one', all: ['Northpass Freight', '$8,420.00'], seconds: 0.5 },
      { name: 'the reminder before it is sent', all: ['Send a reminder', 'ap@northpassfreight.example'], seconds: 0.5 },
      { name: 'the reminder was sent', all: ['Northpass Freight', 'Reminder sent to ap@northpassfreight.example'] },
    ],
    never: [{ name: 'an error message', pattern: /page not found|something went wrong/i }],
    check: (l) => [
      ...only(l, /^POST \/api\/invoices\/INV-\d+\/remind$/),
      ...same(
        'the reminders sent',
        (l.final.invoices as { id: string; activity: string[] }[]).flatMap((x) => x.activity.filter((a) => a.startsWith('Reminder')).map(() => x.id)),
        ['INV-2036'],
      ),
    ],
  },
  {
    id: 'h3',
    split: 'heldout',
    app: h3,
    start: '/',
    goal: 'Make a short video that shows how to bring a teammate in on a support ticket: open "Charged twice for March", first set its priority to Urgent, then add an internal note that mentions Maya Chen and says "please check the refund".',
    shows: [
      { name: 'the ticket is urgent', all: ['Urgent', 'Reply due within the hour'], seconds: 0.5 },
      { name: 'the note is written', all: ['Maya Chen', 'please check the refund'], seconds: 0.5 },
      { name: 'the note on the ticket', all: ['Internal note', 'please check the refund', 'Maya Chen was notified'] },
    ],
    never: [{ name: 'an error message', pattern: /page not found|something went wrong|write something first/i }],
    check: (l) => {
      const list = l.final.tickets as unknown as Ticket[];
      const t = list.find((x) => x.id === '4821')!;
      return [
        ...only(l, /^(PATCH \/api\/tickets\/\d+|POST \/api\/tickets\/\d+\/note)$/),
        ...same('the priority of each ticket', list.map((x) => `${x.id} ${x.priority}`), ['4830 Normal', '4827 High', '4821 Urgent', '4815 Low']),
        ...same('the number of notes', list.flatMap((x) => x.entries.filter((e) => e.kind === 'note')).length, 1),
        ...same('the messages added to the ticket', t.entries.slice(2).map((e) => [e.kind, e.text.toLowerCase().replace(/[^a-z@]+/g, ' ').trim().replace(/^(please check the refund) (@maya chen)$/, '$2 $1'), e.mentions]), [['note', '@maya chen please check the refund', ['maya-chen']]]),
      ];
    },
  },
  {
    id: 'h4',
    split: 'heldout',
    app: h4,
    start: '/',
    goal: 'Make a short video that shows how to roll a feature out gradually: publish the "New checkout" flag to 25% of users in Production, and end when the rollout is complete.',
    shows: [
      { name: 'the new percentage', all: ['Rollout in Production', /\b25\s?%/], seconds: 0.5 },
      { name: 'the confirmation', all: ['Publish to Production', 'new-checkout', /\b10\s?%\s*to\s*25\s?%/i], seconds: 0.5 },
      { name: 'the finished rollout', all: ['Rollout complete', /\b25\s?%/, 'of users in Production'] },
    ],
    never: [{ name: 'an error message', pattern: /page not found|something went wrong/i }],
    check: (l) => {
      const list = l.final.flags as unknown as Flag[];
      return [
        ...only(l, /^POST \/api\/flags\/[a-z-]+\/rollout$/),
        ...same('the rollout of each flag', list.map((f) => `${f.key} ${Object.values(f.envs).map((e) => (e.on ? e.percent : 'off')).join('/')}`), ['dark-mode 100/100/100', 'new-checkout-emails 100/50/0', 'new-checkout 100/50/25', 'smart-search 100/0/0']),
      ];
    },
  },
];
