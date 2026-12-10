import type { StaffMemberRow, StaffPropertyColumn } from './StaffTable';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { PROPERTY_ROLES } from '@/server/rbac';
import { StaffTable } from './StaffTable';

const BELOW_GM = PROPERTY_ROLES.filter(role => role !== 'general_manager');

const member = (userId: string, name: string, extra: Partial<StaffMemberRow> = {}): StaffMemberRow =>
  ({ userId, name, email: null, isOrgAdmin: false, isSelf: false, roles: {}, ...extra });

// Viewed by a GM of Kathmandu who holds no role at Pokhara
const properties: StaffPropertyColumn[] = [
  { id: 'ktm', name: 'Kathmandu', grantable: BELOW_GM },
  { id: 'pkr', name: 'Pokhara', grantable: [] },
];
const members = [
  member('user_owner', 'Owner', { isOrgAdmin: true }),
  member('user_gm', 'Gita (GM)', { isSelf: true, roles: { ktm: 'general_manager' } }),
  member('user_gm2', 'Hari (GM)', { roles: { ktm: 'general_manager' } }),
  member('user_fd', 'Sita', { roles: { ktm: 'front_desk', pkr: 'read_only' } }),
];

function renderTable(setPropertyRole = vi.fn()) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <StaffTable members={members} properties={properties} setPropertyRole={setPropertyRole} />
    </NextIntlClientProvider>,
  );
}

describe('StaffTable', () => {
  it('offers a role picker only where the viewer may change the role', async () => {
    await renderTable();

    await expect.element(page.getByRole('combobox', { name: 'Sita\'s role at Kathmandu' })).toBeInTheDocument();
    // No picker: Pokhara (no staff.manage there), the viewer's own row, another GM, and the org admin
    expect(page.getByRole('combobox').elements()).toHaveLength(1);
    await expect.element(page.getByText('Full access (organization admin)')).toBeInTheDocument();
    await expect.element(page.getByRole('cell', { name: 'Read only' })).toBeInTheDocument();
  });

  it('never offers the GM role to a GM', async () => {
    await renderTable();

    const options = page.getByRole('combobox', { name: 'Sita\'s role at Kathmandu' }).getByRole('option').elements();

    expect(options.map(o => o.textContent)).not.toContain('General manager');
    expect(options.map(o => o.textContent)).toEqual(expect.arrayContaining(['Kitchen staff', 'Waiter']));
    expect(options).toHaveLength(BELOW_GM.length + 1); // + "No access"
  });

  it('saves a change through the action and confirms it', async () => {
    const setPropertyRole = vi.fn().mockResolvedValue({ ok: true, data: { userId: 'user_fd', propertyId: 'ktm', role: 'night_auditor' } });
    await renderTable(setPropertyRole);

    await page.getByRole('combobox', { name: 'Sita\'s role at Kathmandu' }).selectOptions('night_auditor');

    await expect.element(page.getByRole('status')).toHaveTextContent('Saved.');
    expect(setPropertyRole).toHaveBeenCalledWith({ input: { userId: 'user_fd', propertyId: 'ktm', role: 'night_auditor' } });
  });

  it('revokes with "No access" and reports a refused change', async () => {
    const setPropertyRole = vi.fn().mockResolvedValue({ ok: false, error: { code: 'FORBIDDEN', message: 'no' } });
    await renderTable(setPropertyRole);

    await page.getByRole('combobox', { name: 'Sita\'s role at Kathmandu' }).selectOptions('');

    await expect.element(page.getByRole('status')).toHaveTextContent('You can\'t make this change.');
    expect(setPropertyRole).toHaveBeenCalledWith({ input: { userId: 'user_fd', propertyId: 'ktm', role: null } });
    await expect.element(page.getByRole('combobox', { name: 'Sita\'s role at Kathmandu' })).toHaveValue('front_desk');
  });
});
