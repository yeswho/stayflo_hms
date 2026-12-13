import { redirect } from 'next/navigation';
import { getI18nPath } from '@/utils/Helpers';

/** /admin has one page so far: the queue dashboard. */
export default async function AdminIndexPage(props: { params: Promise<{ locale: string }> }) {
  const { locale } = await props.params;
  redirect(getI18nPath('/admin/queues', locale));
}
