import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { storageSettings } from '@/features/platform/adminQueries';
import { StorageSettings } from '@/features/platform/components/StorageSettings';
import { activateStorageTarget, applyStorageCors, deleteStorageTarget, saveStorageTarget, testStorageTarget } from '@/features/platform/storageActions';
import { platformCan, requirePlatform } from '@/server/platform';

type StoragePageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata(props: StoragePageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'AdminStorage' });
  return { title: t('title') };
}

/** Storage targets (ADR-027): support reads them; superadmin adds, tests, activates and removes them. */
export default async function StoragePage(props: StoragePageProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const ctx = await requirePlatform('platform.settings.read');
  const canManage = platformCan(ctx, 'platform.settings.manage');
  return (
    <StorageSettings
      view={await storageSettings(ctx)}
      actions={canManage ? { save: saveStorageTarget, test: testStorageTarget, activate: activateStorageTarget, cors: applyStorageCors, remove: deleteStorageTarget } : null}
    />
  );
}
