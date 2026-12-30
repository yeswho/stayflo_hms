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

/** Import batches (Unit 6.1): blue while the engine works, green once data landed, red when it gave up. */
export const IMPORT_TONE: Record<'uploaded' | 'parsing' | 'parsed' | 'validating' | 'validated' | 'committing' | 'committed' | 'rolling_back' | 'rolled_back' | 'failed' | 'discarded', Tone> = {
  uploaded: 'info',
  parsing: 'info',
  parsed: 'info',
  validating: 'info',
  validated: 'info',
  committing: 'warn',
  committed: 'ok',
  rolling_back: 'warn',
  rolled_back: 'neutral',
  failed: 'danger',
  discarded: 'neutral',
};

/** Events (Unit 14.2): an enquiry waits, a hold needs a decision, a confirmed event is expected, the rest are over. */
export const EVENT_TONE: Record<'enquiry' | 'tentative' | 'confirmed' | 'completed' | 'cancelled' | 'lost', Tone> = {
  enquiry: 'neutral',
  tentative: 'warn',
  confirmed: 'info',
  completed: 'neutral',
  cancelled: 'neutral',
  lost: 'neutral',
};
