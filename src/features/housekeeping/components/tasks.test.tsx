import type { TaskRow } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { MyTasks } from './MyTasks';
import { TaskManager } from './TaskManager';
import '@/styles/global.css';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode; className?: string }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const property = { propertySlug: 'pokhara', propertyId: ID(9) };
const task = (n: number, extra: Partial<TaskRow>): TaskRow => ({
  id: ID(n),
  type: 'stayover',
  status: 'pending',
  roomId: ID(n),
  roomNumber: `10${n}`,
  floor: '1',
  roomTypeCode: 'DLX',
  hkStatus: 'dirty',
  assignedTo: 'user_hka',
  notes: null,
  issue: null,
  finishedOnBoard: false,
  guestIn: false,
  ...extra,
});
const ok = (data: object) => vi.fn().mockResolvedValue({ ok: true, data });

describe('MyTasks, on a phone (Unit 3.2)', () => {
  const tasks = [
    task(1, { type: 'departure', guestIn: true }),
    task(2, {}),
    task(3, { status: 'in_progress', hkStatus: 'pickup' }),
    task(4, { status: 'done', hkStatus: 'clean' }),
  ];

  it('lists the attendant\'s tasks, the one in hand first, with one-tap start and done', async () => {
    await page.viewport(390, 844);
    const actions = { start: ok({ status: 'in_progress' }), finish: ok({ status: 'done', roomStatus: 'clean' }), reportIssue: ok({}) };
    await render(wrap(<MyTasks tasks={tasks} property={property} actions={actions} />));
    const items = page.getByRole('list', { name: 'Your tasks' }).getByRole('listitem');

    await expect.element(page.getByText('1 of 4 done')).toBeVisible();
    await expect.element(items.first()).toHaveTextContent(/103\s*Stayover\s*In progress/);
    await expect.element(items.last()).toHaveTextContent(/104.*Done/);
    // A departure waits for the guest to leave
    await expect.element(page.getByText('The guest hasn\'t checked out yet.')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Done 101' })).toBeDisabled();

    // Touch targets are at least 44px tall
    const done = page.getByRole('button', { name: 'Done 102' });

    expect(done.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);

    await page.getByRole('button', { name: 'Start 102' }).click();

    expect(actions.start).toHaveBeenCalledWith(expect.objectContaining({ ...property, input: { taskId: ID(2) } }));

    await expect.element(page.getByRole('status')).toHaveTextContent('Started room 102.');
    await expect.element(page.getByRole('button', { name: 'Start 102' })).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Done 102' }).click();

    await expect.element(page.getByRole('status')).toHaveTextContent('Room 102 done.');
    await expect.element(page.getByText('2 of 4 done')).toBeVisible();
  });

  it('reports an issue from a bottom sheet', async () => {
    await page.viewport(390, 844);
    const actions = { start: ok({}), finish: ok({}), reportIssue: ok({ id: ID(2) }) };
    await render(wrap(<MyTasks tasks={tasks} property={property} actions={actions} />));
    await page.getByRole('button', { name: 'Report an issue 102' }).click();
    await page.getByRole('button', { name: 'Report', exact: true }).click();

    await expect.element(page.getByText('Describe the issue in at least 3 characters.')).toBeVisible();

    await page.getByLabelText('What\'s wrong').fill('Shower drains slowly');
    await page.getByRole('button', { name: 'Report', exact: true }).click();

    expect(actions.reportIssue).toHaveBeenCalledWith(expect.objectContaining({ input: { taskId: ID(2), issue: 'Shower drains slowly' } }));

    await expect.element(page.getByRole('status')).toHaveTextContent('Issue reported for room 102.');
    await expect.element(page.getByText('Issue: Shower drains slowly')).toBeVisible();
  });

  it('says when there is nothing to do', async () => {
    await render(wrap(<MyTasks tasks={[]} property={property} actions={{ start: ok({}), finish: ok({}), reportIssue: ok({}) }} />));

    await expect.element(page.getByText('No tasks for you today. Your supervisor assigns them.')).toBeVisible();
  });
});

describe('TaskManager (Unit 3.2)', () => {
  const housekeepers = [{ userId: 'user_hka', name: 'Maya Tamang' }, { userId: 'user_hka2', name: 'Ram Thapa' }];
  const tasks = [
    task(1, { type: 'departure', assignedTo: null }),
    task(2, { assignedTo: 'user_hka2' }),
    task(3, { type: 'inspection', assignedTo: null, hkStatus: 'clean' }),
    task(4, { status: 'skipped', notes: 'Do not disturb' }),
  ];
  const renderManager = async () => {
    const actions = { generate: ok({ created: 3 }), assign: ok({ assigned: 1 }), autoSplit: ok({ split: [] }), skip: ok({}) };
    await render(wrap(<TaskManager tasks={tasks} housekeepers={housekeepers} property={property} businessDate="2026-12-07" actions={actions} />));
    return actions;
  };

  it('generates the day, splits it between the people on shift, and assigns by hand', async () => {
    const actions = await renderManager();
    await page.getByRole('button', { name: 'Generate today\'s tasks' }).click();

    expect(actions.generate).toHaveBeenCalledWith(expect.objectContaining({ input: { date: '2026-12-07' } }));

    await expect.element(page.getByRole('status')).toHaveTextContent('Added 3 tasks.');

    await page.getByRole('checkbox', { name: 'Ram Thapa' }).click();
    await page.getByRole('button', { name: 'Give all cleaning to 1 person' }).click();

    expect(actions.autoSplit).toHaveBeenCalledWith(expect.objectContaining({ input: { date: '2026-12-07', userIds: ['user_hka'] } }));

    await page.getByLabelText('Assign Departure clean of room 101').selectOptions('Ram Thapa');

    expect(actions.assign).toHaveBeenCalledWith(expect.objectContaining({ input: { taskIds: [ID(1)], userId: 'user_hka2' } }));

    await expect.element(page.getByRole('status')).toHaveTextContent('Room 101 given to Ram Thapa.');
    await expect.element(page.getByText('2 not assigned')).toBeVisible();
  });

  it('filters by person and skips a task with a reason', async () => {
    const actions = await renderManager();
    await page.getByLabelText('Assigned to').selectOptions('Not assigned');

    await expect.element(page.getByRole('row', { name: /101/ })).toBeVisible();
    await expect.element(page.getByRole('row', { name: /102/ })).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Skip 103' }).click();
    await page.getByLabelText('Why skip room 103').fill('Guest asked');
    await page.getByRole('button', { name: 'Skip', exact: true }).click();

    expect(actions.skip).toHaveBeenCalledWith(expect.objectContaining({ input: { taskId: ID(3), reason: 'Guest asked' } }));

    await expect.element(page.getByRole('status')).toHaveTextContent('Room 103 skipped.');
  });
});
