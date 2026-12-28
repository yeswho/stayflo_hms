import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/PageHeader';
import { connectChannel, disconnectChannel, refreshChannelCatalog, resyncChannel, saveChannelMapping, setChannelStatus, testChannel } from '@/features/channels/actions';
import { ChannelSettings } from '@/features/channels/components/ChannelSettings';
import { getChannelConnections, getChannelMappings } from '@/features/channels/queries';
import { loadKeyring } from '@/libs/KeyringEnv';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type ChannelsPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: ChannelsPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Channels' });

  return { title: t('title_bar') };
}

/** The property's OTA channel-manager connection and its mapping (Units 9.1–9.2, ADR-030): channel.manage. */
export default async function ChannelsSettingsPage(props: ChannelsPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Channels' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'channel.manage')) {
    notFound();
  }
  const connections = await getChannelConnections(ctx);
  const { mappings, choices } = await getChannelMappings(ctx, connections.map(connection => connection.id));

  return (
    <>
      <PageHeader title={t('title_bar')} description={t('title_bar_description')} />
      <ChannelSettings
        connections={connections}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        timezone={ctx.timezone}
        encryptionReady={loadKeyring() !== null}
        allowFake={process.env.NODE_ENV !== 'production'}
        connect={connectChannel}
        test={testChannel}
        disconnect={disconnectChannel}
        mappings={mappings}
        choices={choices}
        refreshCatalog={refreshChannelCatalog}
        saveMapping={saveChannelMapping}
        setStatus={setChannelStatus}
        resync={resyncChannel}
      />
    </>
  );
}
