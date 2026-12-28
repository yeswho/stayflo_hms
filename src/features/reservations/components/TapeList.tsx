'use client';

import type { TapeBar, TapeChart, TapeSource } from '../tape';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/libs/I18nNavigation';
import { addDays } from '@/utils/BusinessDate';
import { formatAd } from '@/utils/nepali-date';
import { inSource } from '../tape';
import { useTapeWords } from './tapeWords';

/**
 * The tape chart as a table (Unit 2.5, PRD accessibility): every room by type with what holds it in the
 * window, then the stays that have no room yet. The same data as the chart, readable line by line.
 */
export function TapeList(props: { chart: TapeChart; propertySlug: string; source?: TapeSource | null }) {
  const t = useTranslations('TapeChart');
  const words = useTapeWords();
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  // With a source filter, only its stays are listed (no blocks), and rooms with none of them drop out (Unit 9.5)
  const source = props.source ?? null;
  const types = props.chart.types.map(type => ({
    ...type,
    rooms: type.rooms
      .map(room => ({ ...room, bars: room.bars.filter(bar => !source || (bar.stay !== null && inSource(bar, source))), outOfService: source ? [] : room.outOfService }))
      .filter(room => !source || room.bars.length > 0),
    unassigned: type.unassigned.map(lane => lane.filter(bar => inSource(bar, source))),
  })).filter(type => !source || type.rooms.length > 0 || type.unassigned.some(lane => lane.length > 0));
  const range = (start: string, end: string) => `${formatAd(start, locale)} – ${formatAd(end, locale)}`;
  // Blocks show their first and last night, like the Room blocks page
  const nights = (start: string, end: string) => (addDays(start, 1) === end ? formatAd(start, locale) : range(start, addDays(end, -1)));
  const stayCells = (bar: TapeBar, unassigned: boolean) => bar.kind === 'out_of_order'
    ? (
        <>
          <td className="px-3 py-2">{t('out_of_order')}</td>
          <td className="px-3 py-2 text-muted-foreground">{bar.reason}</td>
          <td className="px-3 py-2 num whitespace-nowrap">{nights(bar.start, bar.end)}</td>
          <td className="px-3 py-2" />
        </>
      )
    : (
        <>
          <td className="px-3 py-2">
            <Link
              className="
                underline-offset-4
                hover:underline
              "
              href={`/dashboard/${props.propertySlug}/reservations/${bar.stay!.reservationId}`}
            >
              {bar.stay!.guestName}
            </Link>
          </td>
          <td className="px-3 py-2">
            <span className="num whitespace-nowrap">{bar.stay!.confirmationNo}</span>
            {bar.stay!.channel && (
              <span className="
                block text-xs whitespace-nowrap text-muted-foreground
              "
              >
                {bar.stay!.channel}
                {bar.stay!.channelRef && <span className="num">{` · ${bar.stay!.channelRef}`}</span>}
              </span>
            )}
          </td>
          <td className="px-3 py-2 num whitespace-nowrap">{range(bar.stay!.arrival, bar.stay!.departure)}</td>
          <td className="px-3 py-2">{unassigned ? t('no_room') : words.status[bar.stay!.status]}</td>
        </>
      );

  return (
    <div className="overflow-x-auto rounded-md border bg-card">
      <table className="w-full text-sm">
        <caption className="sr-only">{t('list_caption', { from: formatAd(props.chart.start, locale), to: formatAd(props.chart.days.at(-1)!, locale) })}</caption>
        <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-medium">{t('column_room')}</th>
            <th scope="col" className="px-3 py-2 text-left font-medium">{t('column_guest')}</th>
            <th scope="col" className="px-3 py-2 text-left font-medium">{t('column_confirmation')}</th>
            <th scope="col" className="px-3 py-2 text-left font-medium">{t('column_nights')}</th>
            <th scope="col" className="px-3 py-2 text-left font-medium">{t('column_status')}</th>
          </tr>
        </thead>
        {types.map(type => (
          <tbody
            key={type.id}
            className="
              border-b
              last:border-0
            "
          >
            <tr className="border-b bg-muted">
              <th
                scope="colgroup"
                colSpan={5}
                className="px-3 py-1.5 text-left text-xs font-medium"
              >
                <span className="num">{type.code}</span>
                <span className="ml-2 font-normal">{type.name}</span>
              </th>
            </tr>
            {type.rooms.flatMap(room => [
              ...(room.bars.length === 0 && room.outOfService.length === 0
                ? [(
                    <tr
                      key={room.id}
                      className="
                        border-b
                        last:border-0
                      "
                    >
                      <th
                        scope="row"
                        className="px-3 py-2 text-left num font-medium"
                      >
                        {room.number}
                      </th>
                      <td
                        colSpan={4}
                        className="px-3 py-2 text-muted-foreground"
                      >
                        {t('free', { hk: words.hk[room.hkStatus] })}
                      </td>
                    </tr>
                  )]
                : []),
              ...room.bars.map(bar => (
                <tr
                  key={bar.id}
                  className="
                    border-b
                    last:border-0
                  "
                >
                  <th
                    scope="row"
                    className="px-3 py-2 text-left num font-medium"
                  >
                    {room.number}
                  </th>
                  {stayCells(bar, false)}
                </tr>
              )),
              ...room.outOfService.map(flag => (
                <tr
                  key={`${room.id}:${flag.start}`}
                  className="
                    border-b
                    last:border-0
                  "
                >
                  <th
                    scope="row"
                    className="px-3 py-2 text-left num font-medium"
                  >
                    {room.number}
                  </th>
                  <td className="px-3 py-2">{t('out_of_service')}</td>
                  <td className="px-3 py-2 text-muted-foreground">{flag.reason}</td>
                  <td className="px-3 py-2 num whitespace-nowrap">{nights(flag.start, flag.end)}</td>
                  <td className="px-3 py-2" />
                </tr>
              )),
            ])}
            {type.unassigned.flat().map(bar => (
              <tr
                key={bar.id}
                className="
                  border-b
                  last:border-0
                "
              >
                <th
                  scope="row"
                  className="
                    px-3 py-2 text-left font-normal text-muted-foreground
                  "
                >
                  {t('unassigned')}
                </th>
                {stayCells(bar, true)}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      {types.length === 0 && (
        <p className="px-4 py-6 text-sm text-muted-foreground">
          {t('empty')}
        </p>
      )}
    </div>
  );
}
