'use client';

import type { PropertyAction, PropertyRef, RoomRow, RoomTypeRow } from './types';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useRouter } from '@/libs/I18nNavigation';
import { BulkRoomsForm } from './BulkRoomsForm';
import { RoomTypeForm } from './RoomTypeForm';

/**
 * The setup wizard's room type and room steps (Unit 7.2): what the property has so far, then the rooms
 * page's own form, inline. Each save clears the form for the next one and reloads the page's data.
 */
export function RoomSetupStep(props: {
  step: 'room_types' | 'rooms';
  property: PropertyRef;
  types: RoomTypeRow[];
  rooms: RoomRow[];
  action: PropertyAction;
}) {
  const t = useTranslations('RoomsPage');
  const router = useRouter();
  // A fresh form (and idempotency key) after every save
  const [round, setRound] = useState(() => ({ key: crypto.randomUUID(), notice: null as string | null }));
  const saved = (notice: string) => {
    setRound({ key: crypto.randomUUID(), notice });
    router.refresh();
  };
  const call = (input: Record<string, unknown>) => props.action({ ...props.property, input, idempotencyKey: round.key });
  const activeTypes = props.types.filter(type => type.isActive);
  const roomsOf = (typeId: string) => props.rooms.filter(room => room.isActive && room.roomTypeId === typeId);

  return (
    <div className="space-y-6">
      {activeTypes.length > 0 && (
        <table className="w-full text-sm">
          <caption className="sr-only">{props.step === 'rooms' ? t('rooms_title') : t('types_title')}</caption>
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th scope="col" className="py-2 pr-4 font-medium">{t('column_code')}</th>
              <th scope="col" className="py-2 pr-4 font-medium">{t('column_name')}</th>
              <th scope="col" className="py-2 font-medium">{props.step === 'rooms' ? t('column_rooms') : t('column_max')}</th>
            </tr>
          </thead>
          <tbody>
            {activeTypes.map(type => (
              <tr
                key={type.id}
                className="
                  border-b
                  last:border-0
                "
              >
                <td className="py-2 pr-4 num">{type.code}</td>
                <td className="py-2 pr-4">{type.name}</td>
                <td className="py-2 num">
                  {props.step === 'rooms'
                    ? roomsOf(type.id).map(room => room.number).join(', ') || '—'
                    : type.maxOccupancy}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {round.notice && (
        <p
          role="status"
          className="text-sm text-muted-foreground"
        >
          {round.notice}
        </p>
      )}

      {/* The rooms page's form as the step card's lower, full-width part, with its own footer */}
      <div className="-mx-5 -mb-5 flex flex-col border-t pt-5">
        {props.step === 'room_types'
          ? <RoomTypeForm key={round.key} onSubmit={call} onSaved={() => saved(t('notice_type_created'))} />
          : <BulkRoomsForm key={round.key} types={props.types} onSubmit={call} onSaved={count => saved(t('notice_rooms_added', { count }))} />}
      </div>
    </div>
  );
}
