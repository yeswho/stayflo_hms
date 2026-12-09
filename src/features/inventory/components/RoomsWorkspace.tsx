'use client';

import type { PropertyAction, PropertyRef, RoomActions, RoomRow, RoomTypeRow } from './types';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { BulkRoomsForm } from './BulkRoomsForm';
import { RoomForm } from './RoomForm';
import { RoomsByTypeTable, RoomTypesTable } from './RoomTables';
import { RoomTypeForm } from './RoomTypeForm';

type Panel
  = | { kind: 'type'; type?: RoomTypeRow }
    | { kind: 'room'; room?: RoomRow }
    | { kind: 'bulk' };

/**
 * Rooms page body (PRD FR-3.1): room types, then rooms grouped by type. Create and edit happen in a
 * right-hand sheet; nothing is deleted, only deactivated. Without `actions` it is a read-only view.
 */
export function RoomsWorkspace(props: {
  property: PropertyRef;
  types: RoomTypeRow[];
  rooms: RoomRow[];
  actions?: RoomActions;
  /** Called after a successful change, to reload the server data. */
  onChanged: () => void;
}) {
  const t = useTranslations('RoomsPage');
  const tForms = useTranslations('Forms');
  const [panel, setPanel] = useState<Panel | null>(null);
  // One idempotency key per opened form: a retried submission of the same form creates nothing twice
  const [submissionKey, setSubmissionKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [toggling, startToggle] = useTransition();
  const { actions } = props;

  const roomCounts: Record<string, number> = {};
  for (const room of props.rooms) {
    if (room.isActive) {
      roomCounts[room.roomTypeId] = (roomCounts[room.roomTypeId] ?? 0) + 1;
    }
  }
  const hasActiveType = props.types.some(type => type.isActive);

  const open = (next: Panel) => {
    setNotice(null);
    setPanelError(null);
    setSubmissionKey(crypto.randomUUID());
    setPanel(next);
  };
  const call = (action: PropertyAction, input: Record<string, unknown>) =>
    action({ ...props.property, input, idempotencyKey: submissionKey });
  const done = (message: string) => {
    setPanel(null);
    setNotice(message);
    props.onChanged();
  };

  const toggleActive = (kind: 'type' | 'room', id: string, active: boolean) => {
    if (!actions) {
      return;
    }
    setPanelError(null);
    startToggle(async () => {
      const result = await (kind === 'type' ? actions.setRoomTypeActive : actions.setRoomActive)({ ...props.property, input: { id, active } });
      if (result.ok) {
        done(t(active ? 'notice_reactivated' : 'notice_deactivated'));
        return;
      }
      setPanelError(result.error.code === 'CONFLICT' && kind === 'type' && !active
        ? t('error_type_has_rooms')
        : result.error.code === 'CONFLICT' ? t('error_type_inactive') : tForms('error_generic'));
    });
  };

  const activeToggle = (kind: 'type' | 'room', item: { id: string; isActive: boolean }) => (
    <Button
      type="button"
      variant="outline"
      className="ml-auto"
      disabled={toggling}
      onClick={() => toggleActive(kind, item.id, !item.isActive)}
    >
      {item.isActive ? t('deactivate') : t('reactivate')}
    </Button>
  );

  const title = panel?.kind === 'type'
    ? (panel.type ? t('edit_type_title', { code: panel.type.code }) : t('new_type_title'))
    : panel?.kind === 'room'
      ? (panel.room ? t('edit_room_title', { number: panel.room.number }) : t('new_room_title'))
      : t('bulk_title');
  const description = panel?.kind === 'type'
    ? t('type_description')
    : panel?.kind === 'room' ? t('room_description') : t('bulk_description');

  return (
    <div>
      {/* Always mounted so screen readers announce the change; takes no space while empty */}
      <p role="status" className={notice ? 'mb-6 text-sm' : 'sr-only'}>{notice}</p>
      <div className="space-y-10">

        <section aria-labelledby="types-heading" className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 id="types-heading" className="text-base font-semibold">{t('types_title')}</h2>
            {actions && <Button size="sm" onClick={() => open({ kind: 'type' })}>{t('add_type')}</Button>}
          </div>
          {props.types.length === 0
            ? (
                <div className="
                  rounded-md border border-dashed bg-card px-5 py-8 text-sm
                "
                >
                  <p className="font-medium">{t('empty_types_title')}</p>
                  <p className="mt-1 text-muted-foreground">{actions ? t('empty_types_body') : t('empty_types_read_only')}</p>
                </div>
              )
            : <RoomTypesTable types={props.types} roomCounts={roomCounts} onEdit={actions && (type => open({ kind: 'type', type }))} />}
        </section>

        {props.types.length > 0 && (
          <section aria-labelledby="rooms-heading" className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h2 id="rooms-heading" className="text-base font-semibold">
                {t('rooms_title')}
                <span className="
                  ml-2 num text-sm font-normal text-muted-foreground
                "
                >
                  {props.rooms.filter(room => room.isActive).length}
                </span>
              </h2>
              {actions && hasActiveType && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => open({ kind: 'room' })}>{t('add_room')}</Button>
                  <Button size="sm" onClick={() => open({ kind: 'bulk' })}>{t('add_rooms')}</Button>
                </div>
              )}
            </div>
            {props.rooms.length === 0
              ? (
                  <div className="
                    rounded-md border border-dashed bg-card px-5 py-8 text-sm
                  "
                  >
                    <p className="font-medium">{t('empty_rooms_title')}</p>
                    <p className="mt-1 text-muted-foreground">{actions ? t('empty_rooms_body') : t('empty_rooms_read_only')}</p>
                  </div>
                )
              : <RoomsByTypeTable types={props.types} rooms={props.rooms} onEdit={actions && (room => open({ kind: 'room', room }))} />}
          </section>
        )}

        {actions && (
          <Sheet open={panel !== null} onOpenChange={isOpen => !isOpen && setPanel(null)}>
            <SheetContent className="
              w-full gap-0
              sm:max-w-md
            "
            >
              <SheetHeader className="px-5 pt-5 pb-4">
                <SheetTitle>{title}</SheetTitle>
                <SheetDescription>{description}</SheetDescription>
              </SheetHeader>
              {panelError && (
                <p
                  role="alert"
                  className="mx-5 mb-4 text-sm text-destructive"
                >
                  {panelError}
                </p>
              )}

              {panel?.kind === 'type' && (
                <RoomTypeForm
                  initial={panel.type}
                  onSubmit={input => panel.type
                    ? call(actions.updateRoomType, { ...input, id: panel.type.id })
                    : call(actions.createRoomType, input)}
                  onSaved={() => done(t(panel.type ? 'notice_saved' : 'notice_type_created'))}
                  footer={panel.type && activeToggle('type', panel.type)}
                />
              )}
              {panel?.kind === 'room' && (
                <RoomForm
                  types={props.types}
                  initial={panel.room}
                  onSubmit={input => panel.room
                    ? call(actions.updateRoom, { ...input, id: panel.room.id })
                    : call(actions.createRoom, input)}
                  onSaved={() => done(t(panel.room ? 'notice_saved' : 'notice_room_created'))}
                  footer={panel.room && activeToggle('room', panel.room)}
                />
              )}
              {panel?.kind === 'bulk' && (
                <BulkRoomsForm
                  types={props.types}
                  onSubmit={input => call(actions.bulkAddRooms, input)}
                  onSaved={count => done(t('notice_rooms_added', { count }))}
                />
              )}
            </SheetContent>
          </Sheet>
        )}
      </div>
    </div>
  );
}
