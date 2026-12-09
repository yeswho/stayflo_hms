import type { Access } from '@/server/rbac';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import { Can } from './Can';

const frontDesk: Access = { orgRole: 'org:member', impersonatorUserId: null, grants: [{ propertyId: 'p1', role: 'front_desk' }] };
const admin: Access = { orgRole: 'org:admin', impersonatorUserId: null };

describe('Can', () => {
  it('hides controls the user has no permission for', async () => {
    await render(<Can access={frontDesk} permission="payment.refund"><button type="button">Refund</button></Can>);

    await expect.element(page.getByRole('button', { name: 'Refund' })).not.toBeInTheDocument();
  });

  it('shows controls the user has permission for', async () => {
    await render(<Can access={frontDesk} permission="payment.collect"><button type="button">Collect</button></Can>);

    await expect.element(page.getByRole('button', { name: 'Collect' })).toBeInTheDocument();
  });

  it('checks the permission on a specific property when given one', async () => {
    await render(<Can access={frontDesk} permission="reservation.create" propertyId="p2"><button type="button">Book</button></Can>);

    await expect.element(page.getByRole('button', { name: 'Book' })).not.toBeInTheDocument();
  });

  it('hides blocked actions from an org admin while support impersonates them', async () => {
    await render(<Can access={{ ...admin, impersonatorUserId: 'user_support' }} permission="payment.refund"><button type="button">Refund</button></Can>);

    await expect.element(page.getByRole('button', { name: 'Refund' })).not.toBeInTheDocument();
  });
});
