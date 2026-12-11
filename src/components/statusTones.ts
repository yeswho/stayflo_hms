/**
 * The four signal tones (DESIGN.md, Signal Tones). Every record state maps to one of them or to neutral, so
 * a dirty room, a cooking ticket and a late pick-up read the same way across screens.
 */
export type Tone = 'ok' | 'info' | 'warn' | 'danger' | 'neutral';

export const HK_TONE: Record<'inspected' | 'clean' | 'dirty' | 'pickup', Tone> = {
  inspected: 'ok',
  clean: 'info',
  dirty: 'warn',
  pickup: 'warn',
};

export const STAY_TONE: Record<'confirmed' | 'checked_in' | 'checked_out' | 'cancelled' | 'no_show', Tone> = {
  confirmed: 'info',
  checked_in: 'ok',
  checked_out: 'neutral',
  cancelled: 'neutral',
  no_show: 'danger',
};

export const TICKET_TONE: Record<'placed' | 'preparing' | 'ready' | 'delivered' | 'cancelled', Tone> = {
  placed: 'info',
  preparing: 'warn',
  ready: 'ok',
  delivered: 'neutral',
  cancelled: 'neutral',
};
