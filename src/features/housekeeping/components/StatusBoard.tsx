'use client';

import type { BoardRoom } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { BedDouble } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { selectClass } from '@/components/form/fieldProps';
import { StatusBadge } from '@/components/StatusBadge';
import { HK_TONE } from '@/components/statusTones';
import { Button } from '@/components/ui/button';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';

type HkStatus = BoardRoom['hkStatus'];
type PropertyRef = { propertySlug: string; propertyId: string };
type SetStatus = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type Filters = { floor: string; status: '' | HkStatus | 'out_of_order'; occupancy: '' | 'vacant' | 'occupied' | 'due_out' | 'arrival'; attendant: string };

const STATUS_ORDER: HkStatus[] = ['dirty', 'pickup', 'clean', 'inspected'];
const NO_FLOOR = '-';
const NOBODY = '-';
const FORWARD_ORDER: HkStatus[] = ['clean', 'inspected', 'pickup'];

/**
 * The room status board (FR-9.1, Unit 3.1): every room's housekeeping status, occupancy, today's arrival
 * and tonight's block, filtered by floor, status and occupancy. Each row offers the moves the status
 * machine allows from where the room is; a move shows at once and the page reloads behind it. A room out
 * of order tonight leads with that, its cleaning status kept beside it in grey, and counts as out of order
 * rather than as clean or inspected; out of service only adds a tag, since the room is still sold.
 */
export function StatusBoard(props: {
  rooms: BoardRoom[];
  property: PropertyRef;
  can: { update: boolean; inspect: boolean; block: boolean };
  /** Housekeepers by user id, for the attendant filter and column (Unit 3.2). */
  housekeepers: { userId: string; name: string }[];
  /** The status machine (inventory's HK_TRANSITIONS): the moves allowed from each status. */
  transitions: Record<HkStatus, readonly HkStatus[]>;
  setStatus: SetStatus;
}) {
  const t = useTranslations('Housekeeping');
  const router = useRouter();
  const [filters, setFilters] = useState<Filters>({ floor: '', status: '', occupancy: '', attendant: '' });
  // Moves saved since the page loaded, shown until the reload brings them in
  const [saved, setSaved] = useState<Record<string, HkStatus>>({});
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const statusWord: Record<HkStatus, string> = { dirty: t('hk_dirty'), pickup: t('hk_pickup'), clean: t('hk_clean'), inspected: t('hk_inspected') };
  const moveWord: Record<HkStatus, string> = { dirty: t('mark_dirty'), pickup: t('mark_pickup'), clean: t('mark_clean'), inspected: t('mark_inspected') };
  const occupancyWord = { vacant: t('vacant'), occupied: t('occupied'), due_out: t('due_out') };

  // Out of order outranks the cleaning status: such a room isn't ready, however clean it is
  const outOfOrder = (r: BoardRoom) => r.block?.type === 'out_of_order';
  const rooms = props.rooms.map(r => ({ ...r, hkStatus: saved[r.id] ?? r.hkStatus }));
  const floors = [...new Set(rooms.map(r => r.floor ?? NO_FLOOR))];
  const shown = rooms.filter(r =>
    (!filters.floor || (r.floor ?? NO_FLOOR) === filters.floor)
    && (!filters.status || (filters.status === 'out_of_order' ? outOfOrder(r) : r.hkStatus === filters.status && !outOfOrder(r)))
    && (!filters.occupancy || (filters.occupancy === 'arrival' ? r.arrival : r.occupancy === filters.occupancy))
    && (!filters.attendant || (filters.attendant === NOBODY ? r.attendant === null : r.attendant === filters.attendant)));
  const nameOf = new Map(props.housekeepers.map(h => [h.userId, h.name]));
  const countOf = (status: HkStatus) => rooms.filter(r => r.hkStatus === status && !outOfOrder(r)).length;
  const set = (key: keyof Filters) => (event: React.ChangeEvent<HTMLSelectElement>) => setFilters(f => ({ ...f, [key]: event.target.value }));

  const move = async (room: BoardRoom, to: HkStatus) => {
    setPending(room.id);
    setNotice(null);
    setError(null);
    const result = await props.setStatus({ ...props.property, input: { roomId: room.id, from: room.hkStatus, to }, idempotencyKey: crypto.randomUUID() });
    setPending(null);
    if (result.ok) {
      setSaved(s => ({ ...s, [room.id]: to }));
      const closed = (result.data as { tasksClosed?: number } | undefined)?.tasksClosed ?? 0;
      setNotice(closed > 0
        ? t('moved_tasks_closed', { room: room.number, status: statusWord[to], count: closed })
        : t('moved', { room: room.number, status: statusWord[to] }));
    } else {
      const now = result.error.fieldErrors?.hkStatus?.[0] as HkStatus | undefined;
      setError(now && now in statusWord
        ? t('error_changed', { room: room.number, status: statusWord[now] })
        : result.error.code === 'FORBIDDEN' ? t('error_forbidden') : t('error_generic'));
      if (now && now in statusWord) {
        setSaved(s => ({ ...s, [room.id]: now }));
      }
    }
    router.refresh();
  };

  return (
    <div className="space-y-4">
      <p role="status" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <fieldset className="flex flex-wrap items-end gap-3">
        <legend className="sr-only">{t('filters')}</legend>
        <label className="grid gap-1 text-xs text-muted-foreground">
          {t('filter_floor')}
          <select className={cn(selectClass, 'w-36 text-foreground')} value={filters.floor} onChange={set('floor')}>
            <option value="">{t('all_floors')}</option>
            {floors.map(f => <option key={f} value={f}>{f === NO_FLOOR ? t('no_floor') : t('floor', { floor: f })}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          {t('filter_status')}
          <select className={cn(selectClass, 'w-40 text-foreground')} value={filters.status} onChange={set('status')}>
            <option value="">{t('all_statuses')}</option>
            {STATUS_ORDER.map(s => <option key={s} value={s}>{t('status_option', { status: statusWord[s], count: countOf(s) })}</option>)}
            <option value="out_of_order">{t('status_option', { status: t('out_of_order'), count: rooms.filter(outOfOrder).length })}</option>
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          {t('filter_occupancy')}
          <select className={cn(selectClass, 'w-40 text-foreground')} value={filters.occupancy} onChange={set('occupancy')}>
            <option value="">{t('all_occupancy')}</option>
            <option value="vacant">{t('vacant')}</option>
            <option value="occupied">{t('occupied')}</option>
            <option value="due_out">{t('due_out')}</option>
            <option value="arrival">{t('arrivals')}</option>
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          {t('filter_attendant')}
          <select className={cn(selectClass, 'w-40 text-foreground')} value={filters.attendant} onChange={set('attendant')}>
            <option value="">{t('all_attendants')}</option>
            <option value={NOBODY}>{t('no_attendant')}</option>
            {props.housekeepers.map(h => <option key={h.userId} value={h.userId}>{h.name}</option>)}
          </select>
        </label>
        <p className="pb-2 text-xs text-muted-foreground" aria-live="polite">
          {t('showing', { shown: shown.length, total: rooms.length })}
        </p>
      </fieldset>

      {shown.length === 0
        ? (
            <EmptyState icon={BedDouble} title={rooms.length === 0 ? t('no_rooms') : t('no_match')} />
          )
        : (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('caption')}</caption>
                <thead className="
                  border-b bg-muted/40 text-xs text-muted-foreground
                "
                >
                  <tr>
                    <th
                      scope="col"
                      className="
                        px-4 py-2 text-left font-medium
                        max-sm:px-2
                      "
                    >
                      {t('col_room')}
                    </th>
                    <th
                      scope="col"
                      className="
                        px-4 py-2 text-left font-medium
                        max-sm:hidden max-sm:px-2
                      "
                    >
                      {t('col_floor')}
                    </th>
                    <th
                      scope="col"
                      className="
                        px-4 py-2 text-left font-medium
                        max-sm:px-2
                      "
                    >
                      {t('col_status')}
                    </th>
                    <th
                      scope="col"
                      className="
                        px-4 py-2 text-left font-medium
                        max-sm:px-2
                      "
                    >
                      {t('col_occupancy')}
                    </th>
                    <th
                      scope="col"
                      className="
                        px-4 py-2 text-left font-medium
                        max-md:hidden
                        max-sm:px-2
                      "
                    >
                      {t('col_block')}
                    </th>
                    <th
                      scope="col"
                      className="
                        px-4 py-2
                        max-sm:px-2
                      "
                    >
                      <span className="sr-only">
                        {t('col_actions')}
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => {
                    const allowed = props.can.update ? props.transitions[r.hkStatus].filter(to => to !== 'inspected' || props.can.inspect) : [];
                    // Forward moves, the likeliest first (on a phone only that one shows); "dirty" keeps its own slot
                    const forward = FORWARD_ORDER.filter(to => allowed.includes(to));
                    return (
                      <tr
                        key={r.id}
                        className="
                          border-b
                          last:border-0
                        "
                      >
                        <th
                          scope="row"
                          className="
                            px-4 py-2 text-left font-medium whitespace-nowrap
                            max-sm:px-2
                          "
                        >
                          <span className="num">{r.number}</span>
                          <span className="
                            ml-2 num text-xs font-normal text-muted-foreground
                            max-sm:hidden
                          "
                          >
                            {r.roomTypeCode}
                          </span>
                        </th>
                        <td className="
                          px-4 py-2 num
                          max-sm:hidden max-sm:px-2
                        "
                        >
                          {r.floor ?? '–'}
                        </td>
                        {/* Status in words; Dirty in ink weight, as on the tape chart */}
                        <td className="
                          px-4 py-2
                          max-sm:px-2
                        "
                        >
                          {outOfOrder(r)
                            ? (
                                <span className="
                                  inline-flex flex-wrap items-center gap-x-2
                                  gap-y-1
                                "
                                >
                                  <StatusBadge tone="danger">{t('out_of_order')}</StatusBadge>
                                  <span className="
                                    text-xs text-muted-foreground
                                  "
                                  >
                                    {statusWord[r.hkStatus]}
                                  </span>
                                </span>
                              )
                            : (
                                <span className="
                                  inline-flex flex-wrap items-center gap-x-2
                                  gap-y-1
                                "
                                >
                                  <StatusBadge tone={HK_TONE[r.hkStatus]}>{statusWord[r.hkStatus]}</StatusBadge>
                                  {r.block?.type === 'out_of_service' && (
                                    <span className="
                                      text-xs text-muted-foreground
                                    "
                                    >
                                      {t('out_of_service')}
                                    </span>
                                  )}
                                </span>
                              )}
                        </td>
                        <td className="
                          px-4 py-2
                          max-sm:px-2
                        "
                        >
                          <span className={r.occupancy === 'vacant'
                            ? `text-muted-foreground`
                            : undefined}
                          >
                            {occupancyWord[r.occupancy]}
                          </span>
                          {r.arrival && (
                            <span className="
                              block text-xs text-muted-foreground
                            "
                            >
                              {t('arrival_today')}
                            </span>
                          )}
                          {r.attendant && (
                            <span className="
                              block text-xs text-muted-foreground
                            "
                            >
                              {nameOf.get(r.attendant) ?? r.attendant}
                            </span>
                          )}
                        </td>
                        <td className="
                          px-4 py-2
                          max-md:hidden
                          max-sm:px-2
                        "
                        >
                          {r.block
                            ? (
                                <>
                                  {r.block.type === 'out_of_order' ? t('out_of_order') : t('out_of_service')}
                                  <span className="
                                    block text-xs text-muted-foreground
                                  "
                                  >
                                    {r.block.reason}
                                  </span>
                                </>
                              )
                            : props.can.block && (
                              <Link
                                href={`/dashboard/${props.property.propertySlug}/room-blocks?room=${r.id}`}
                                className="
                                  text-xs text-muted-foreground
                                  underline-offset-4
                                  hover:text-foreground hover:underline
                                "
                              >
                                {t('block')}
                                <span className="sr-only">{` ${r.number}`}</span>
                              </Link>
                            )}
                        </td>
                        <td className="
                          px-4 py-2
                          max-sm:px-2
                        "
                        >
                          <div className="flex items-center justify-end gap-1">
                            {forward.map((to, n) => (
                              <Button
                                key={to}
                                type="button"
                                size="sm"
                                variant="outline"
                                className={n > 0 ? 'max-sm:hidden' : undefined}
                                pending={pending === r.id}
                                onClick={() => move(r, to)}
                              >
                                {moveWord[to]}
                                <span className="sr-only">{` ${r.number}`}</span>
                              </Button>
                            ))}
                            <span className="
                              flex w-24 justify-end
                              max-sm:hidden
                            "
                            >
                              {allowed.includes('dirty') && (
                                <Button type="button" size="sm" variant="ghost" pending={pending === r.id} onClick={() => move(r, 'dirty')}>
                                  {moveWord.dirty}
                                  <span className="sr-only">{` ${r.number}`}</span>
                                </Button>
                              )}
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
    </div>
  );
}
