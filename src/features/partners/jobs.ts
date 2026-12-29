import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { and, eq } from 'drizzle-orm';
import { renderPartnerInvite, sendEmailOnce } from '@/features/notifications';
import messages from '@/locales/en.json';
import { companyAccount, property } from '@/models/Schema';
import { partnerMember } from './schema';
import 'server-only';

// `partner.invited` (tenant, Unit 12.2): emails someone their invitation to a company account's partner
// portal, in English (it goes to a company's or agency's staff). Once per invitation: the send is
// deduplicated on the member and when they were invited, and skipped once the invitation is claimed or ended.

export const partnerInvited: JobHandler<TopicPayload<'partner.invited'>> = async ({ tx, orgId, payload }) => {
  const scope = { orgId: orgId!, propertyId: payload.propertyId };
  const [row] = await tx
    .select({ email: partnerMember.email, name: partnerMember.name, status: partnerMember.status, updatedAt: partnerMember.updatedAt, account: companyAccount.name, hotel: property.name })
    .from(partnerMember)
    .innerJoin(companyAccount, eq(companyAccount.id, partnerMember.companyAccountId))
    .innerJoin(property, eq(property.id, partnerMember.propertyId))
    .where(and(eq(partnerMember.orgId, scope.orgId), eq(partnerMember.propertyId, scope.propertyId), eq(partnerMember.id, payload.memberId)));
  if (!row || row.status !== 'invited') {
    return { skipped: row ? row.status : 'missing' };
  }
  const rendered = renderPartnerInvite({ hotel: row.hotel, account: row.account, name: row.name, email: row.email, portalUrl: payload.portalUrl }, messages.PartnerInviteEmail);
  return sendEmailOnce(tx, scope, { dedupeKey: `partner_invite:${payload.memberId}:${row.updatedAt.toISOString()}`, kind: 'partner_invite', to: row.email, language: 'en', ...rendered });
};
