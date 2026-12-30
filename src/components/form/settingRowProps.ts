// What the settings rows (`SettingRows.tsx`) share with the controls in them: plain values, so the
// component file exports only components.

/** The width of a row's control column: a text field or a select, or a number (`w-28`) with its unit. */
export const CONTROL = 'w-[13.5rem] shrink-0';

/**
 * The accessible name of a control with a unit: its row's label, then the unit shown beside it ("Theatre
 * people"). Spread on the control whose row and `RowControl` carry the same `id`.
 */
export function withUnit(id: string) {
  return { 'aria-labelledby': `${id}-label ${id}-unit` } as const;
}
