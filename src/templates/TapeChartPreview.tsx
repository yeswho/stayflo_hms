import { useLocale, useTranslations } from 'next-intl';
import { cn } from '@/utils/Helpers';
import { adToBs, formatAd, formatBs, toDevanagariDigits } from '@/utils/nepali-date';
import { addDays } from './landing';
import { Logo } from './Logo';

/** Nights shown, and which of them is the business date. */
const NIGHTS = 10;
const TODAY = 2;

type Bar = { from: number; to: number; guest?: string; kind: 'in_house' | 'confirmed' | 'out_of_order' };

/**
 * Illustrative stays: names and rooms are examples, laid out around today's date the way the real tape
 * chart draws them (arrival afternoon to departure morning; in house in ink, confirmed outlined, out of
 * order hatched).
 */
const ROOMS: { number: string; type: string; bars: Bar[] }[] = [
  { number: '101', type: 'DLX', bars: [{ from: -1, to: 3, guest: 'Sharma', kind: 'in_house' }, { from: 5, to: 8, guest: 'Müller', kind: 'confirmed' }] },
  { number: '102', type: 'DLX', bars: [{ from: 2, to: 5, guest: 'Gurung', kind: 'confirmed' }, { from: 7, to: 11, guest: 'Adhikari', kind: 'confirmed' }] },
  { number: '103', type: 'DLX', bars: [{ from: 0, to: 2, kind: 'out_of_order' }, { from: 4, to: 11, guest: 'Chen', kind: 'confirmed' }] },
  { number: '201', type: 'STD', bars: [{ from: 0, to: 3, guest: 'Thapa', kind: 'in_house' }, { from: 4, to: 7, guest: 'Rai', kind: 'confirmed' }] },
  { number: '202', type: 'STD', bars: [{ from: 3, to: 5, guest: 'Tamang', kind: 'confirmed' }, { from: 6, to: 9, guest: 'Lama', kind: 'confirmed' }] },
  { number: '203', type: 'STD', bars: [{ from: -2, to: 4, guest: 'Wilson', kind: 'in_house' }, { from: 8, to: 11, guest: 'Basnet', kind: 'confirmed' }] },
  { number: '204', type: 'STE', bars: [{ from: 1, to: 4, guest: 'Shrestha', kind: 'in_house' }, { from: 6, to: 10, guest: 'Karki', kind: 'confirmed' }] },
];

const BAR_STYLE: Record<Bar['kind'], string> = {
  in_house: 'border-primary bg-primary text-primary-foreground',
  confirmed: 'border-foreground/70 bg-card',
  out_of_order: 'border-border tape-hatch text-muted-foreground',
};

/**
 * The hero's picture: StayFlo's own tape chart as live HTML, not a screenshot, so it follows the theme
 * and the language. Read as one image by assistive tech.
 */
export function TapeChartPreview(props: { today: string }) {
  const t = useTranslations('Hero');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const first = addDays(props.today, -TODAY);
  const nights = Array.from({ length: NIGHTS }, (_, i) => addDays(first, i));
  const digits = (text: string) => (locale === 'ne' ? toDevanagariDigits(text) : text);

  return (
    <div
      role="img"
      aria-label={t('frame_label')}
      className="overflow-hidden rounded-xl border bg-card"
    >
      <div className="
        flex h-11 items-center gap-2 border-b px-3 text-sm
        [&_svg]:size-5
      "
      >
        <Logo isTextHidden />
        <span className="text-muted-foreground">/</span>
        <span className="font-medium">Kathmandu Thamel</span>
        <span className="
          text-muted-foreground
          max-sm:hidden
        "
        >
          /
        </span>
        <span className="
          text-muted-foreground
          max-sm:hidden
        "
        >
          {t('frame_title')}
        </span>
        <span className="
          ml-auto flex items-center gap-2 rounded-md border px-2 py-0.5 text-xs
        "
        >
          <span className="
            text-muted-foreground
            max-sm:hidden
          "
          >
            {t('frame_business_date')}
          </span>
          <span className="num">{formatBs(adToBs(props.today), { locale })}</span>
          <span
            className="
              num text-muted-foreground
              max-md:hidden
            "
          >
            {formatAd(props.today, locale)}
          </span>
        </span>
      </div>

      <div className="overflow-hidden">
        <div className="min-w-176">
          <div className="
            grid grid-cols-[5.5rem_1fr] border-b text-xs text-muted-foreground
          "
          >
            <div className="flex items-end px-3 pb-1.5">{t('frame_room')}</div>
            <div className="grid grid-cols-10">
              {nights.map((night, i) => (
                <div
                  key={night}
                  className={cn('border-l px-1.5 pt-2 pb-1.5', i === TODAY && `
                    bg-accent text-foreground
                  `)}
                >
                  <div className="num font-medium">{digits(String(Number(night.slice(8))))}</div>
                  <div className="num text-xs">{digits(String(adToBs(night).day))}</div>
                </div>
              ))}
            </div>
          </div>

          {ROOMS.map(room => (
            <div
              key={room.number}
              className="
                grid grid-cols-[5.5rem_1fr] border-b
                last:border-b-0
              "
            >
              <div className="flex items-center gap-2 px-3 text-sm">
                <span className="num font-medium">{digits(room.number)}</span>
                <span className="num text-xs text-muted-foreground">{room.type}</span>
              </div>
              <div
                className="relative h-9 tape-track"
                style={{ '--tape-days': NIGHTS, '--tape-today': `${(TODAY / (NIGHTS - 1)) * 100}%` } as React.CSSProperties}
              >
                {room.bars.map((bar) => {
                  const start = Math.max(bar.from + 0.5, 0);
                  const end = Math.min(bar.to + 0.5, NIGHTS);
                  return (
                    <span
                      key={bar.from}
                      className={cn(`
                        absolute inset-y-1 flex items-center overflow-hidden
                        rounded-sm border px-1.5 text-xs whitespace-nowrap
                      `, BAR_STYLE[bar.kind], bar.from + 0.5 < 0 && `
                        rounded-l-none border-l-0
                      `, bar.to + 0.5 > NIGHTS && 'rounded-r-none border-r-0')}
                      style={{ left: `calc(${(start / NIGHTS) * 100}% + 2px)`, width: `calc(${((end - start) / NIGHTS) * 100}% - 4px)` }}
                    >
                      {bar.guest}
                    </span>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="
        flex flex-wrap items-center gap-x-5 gap-y-1 border-t px-3 py-2 text-xs
        text-muted-foreground
      "
      >
        {(['in_house', 'confirmed', 'out_of_order'] as const).map(kind => (
          <span key={kind} className="flex items-center gap-1.5">
            <span className={cn('h-2.5 w-4 rounded-[3px] border', BAR_STYLE[kind])} />
            {t(`frame_${kind}`)}
          </span>
        ))}
      </div>
    </div>
  );
}
