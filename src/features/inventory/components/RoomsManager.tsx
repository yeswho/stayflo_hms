'use client';

import type { PropertyRef, RoomActions, RoomRow, RoomTypeRow } from './types';
import { useRouter } from '@/libs/I18nNavigation';
import { RoomsWorkspace } from './RoomsWorkspace';

/** The rooms workspace, reloading the page's server data after each change. */
export function RoomsManager(props: {
  property: PropertyRef;
  types: RoomTypeRow[];
  rooms: RoomRow[];
  actions?: RoomActions;
}) {
  const router = useRouter();
  return <RoomsWorkspace {...props} onChanged={() => router.refresh()} />;
}
