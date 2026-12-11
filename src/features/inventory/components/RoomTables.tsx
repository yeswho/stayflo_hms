'use client';

import type { RoomRow, RoomTypeRow } from './types';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/utils/Helpers';

const th = 'px-3 py-2 text-xs font-medium text-muted-foreground';
const td = 'px-3 py-2';
/** Secondary columns hidden on phones (settings are a desktop and tablet task, PRD §5). */
const wide = 'max-sm:hidden';
/** Repeated row actions stay quiet until hovered or focused. */
const editClass = `
  text-muted-foreground
  hover:text-foreground
  focus-visible:text-foreground
`;

function Inactive() {
  const t = useTranslations('RoomsPage');
  return <Badge variant="outline" className="font-normal text-muted-foreground">{t('inactive')}</Badge>;
}

/** Room types with occupancy limits and how many active rooms each has. */
export function RoomTypesTable(props: {
  types: RoomTypeRow[];
  roomCounts: Record<string, number>;
  onEdit?: (type: RoomTypeRow) => void;
}) {
  const t = useTranslations('RoomsPage');

  return (
    <div className="overflow-x-auto rounded-md border bg-card">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{t('types_title')}</caption>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>{t('column_code')}</th>
            <th scope="col" className={cn(th, 'w-full')}>{t('column_name')}</th>
            <th
              scope="col"
              className={cn(th, wide, `text-right whitespace-nowrap`)}
            >
              {t('column_base')}
            </th>
            <th scope="col" className={cn(th, 'text-right whitespace-nowrap')}>{t('column_max')}</th>
            <th scope="col" className={cn(th, wide, 'text-right')}>{t('column_adults')}</th>
            <th scope="col" className={cn(th, wide, 'text-right')}>{t('column_children')}</th>
            <th scope="col" className={cn(th, 'text-right')}>{t('column_rooms')}</th>
            {props.onEdit && (
              <th scope="col" className={th}>
                <span className="sr-only">
                  {t('column_actions')}
                </span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {props.types.map(type => (
            <tr
              key={type.id}
              className={cn(`
                border-b
                last:border-0
              `, !type.isActive && `text-muted-foreground`)}
            >
              <td className={cn(td, 'num font-medium')}>{type.code}</td>
              <th scope="row" className={cn(td, 'font-normal')}>
                <span className="flex items-center gap-2">
                  {type.name}
                  {!type.isActive && <Inactive />}
                </span>
              </th>
              <td className={cn(td, wide, 'text-right num')}>{type.baseOccupancy}</td>
              <td className={cn(td, 'text-right num')}>{type.maxOccupancy}</td>
              <td className={cn(td, wide, 'text-right num')}>{type.maxAdults}</td>
              <td className={cn(td, wide, 'text-right num')}>{type.maxChildren}</td>
              <td className={cn(td, 'text-right num')}>{props.roomCounts[type.id] ?? 0}</td>
              {props.onEdit && (
                <td className="p-1 text-right">
                  <Button variant="ghost" size="sm" className={editClass} aria-label={t('edit_type_label', { code: type.code })} onClick={() => props.onEdit!(type)}>
                    {t('edit')}
                  </Button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Every room, grouped under its type in the room types' order. */
export function RoomsByTypeTable(props: {
  types: RoomTypeRow[];
  rooms: RoomRow[];
  onEdit?: (room: RoomRow) => void;
}) {
  const t = useTranslations('RoomsPage');
  const groups = props.types
    .map(type => ({ type, rooms: props.rooms.filter(room => room.roomTypeId === type.id) }))
    .filter(group => group.rooms.length > 0);
  const columns = props.onEdit ? 5 : 4;

  return (
    <div className="overflow-x-auto rounded-md border bg-card">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{t('rooms_title')}</caption>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>{t('column_number')}</th>
            <th scope="col" className={th}>{t('column_floor')}</th>
            <th scope="col" className={cn(th, 'w-full')}>{t('column_features')}</th>
            <th scope="col" className={th}><span className="sr-only">{t('column_status')}</span></th>
            {props.onEdit && (
              <th scope="col" className={th}>
                <span className="sr-only">
                  {t('column_actions')}
                </span>
              </th>
            )}
          </tr>
        </thead>
        {groups.map(({ type, rooms }) => (
          <tbody key={type.id}>
            <tr className="border-b bg-muted/60">
              <th
                scope="colgroup"
                colSpan={columns}
                className="px-3 py-1.5 text-xs font-medium"
              >
                <span className="num">{type.code}</span>
                <span className="text-muted-foreground">{` · ${type.name} · `}</span>
                <span className="text-muted-foreground">{t('room_count', { count: rooms.length })}</span>
              </th>
            </tr>
            {rooms.map(room => (
              <tr
                key={room.id}
                className={cn('border-b', !room.isActive && `
                  text-muted-foreground
                `)}
              >
                <th scope="row" className={cn(td, 'num font-medium')}>{room.number}</th>
                <td className={cn(td, 'num')}>
                  {room.floor ?? (
                    <span className="text-muted-foreground">
                      –
                    </span>
                  )}
                </td>
                <td className={cn(td, 'text-muted-foreground')}>{room.features.join(', ')}</td>
                <td className={td}>{!room.isActive && <Inactive />}</td>
                {props.onEdit && (
                  <td className="p-1 text-right">
                    <Button variant="ghost" size="sm" className={editClass} aria-label={t('edit_room_label', { number: room.number })} onClick={() => props.onEdit!(room)}>
                      {t('edit')}
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
