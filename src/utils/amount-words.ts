import { minorDigits } from './money';

// Amounts in words for invoices (FR-13.1), in the South Asian system the guest reads: thousand, lakh,
// crore (English) and हजार, लाख, करोड, अर्ब, खर्ब (Nepali). Exact on bigint minor units.

const EN_ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

/** Nepali has a distinct word for every number 0–99. */
const NE_0_99 = [
  'शून्य',
  'एक',
  'दुई',
  'तीन',
  'चार',
  'पाँच',
  'छ',
  'सात',
  'आठ',
  'नौ',
  'दस',
  'एघार',
  'बाह्र',
  'तेह्र',
  'चौध',
  'पन्ध्र',
  'सोह्र',
  'सत्र',
  'अठार',
  'उन्नाइस',
  'बीस',
  'एक्काइस',
  'बाइस',
  'तेइस',
  'चौबीस',
  'पच्चीस',
  'छब्बीस',
  'सत्ताइस',
  'अठ्ठाइस',
  'उनन्तीस',
  'तीस',
  'एकतीस',
  'बत्तीस',
  'तेत्तीस',
  'चौँतीस',
  'पैँतीस',
  'छत्तीस',
  'सैँतीस',
  'अठतीस',
  'उनन्चालीस',
  'चालीस',
  'एकचालीस',
  'बयालीस',
  'त्रिचालीस',
  'चवालीस',
  'पैँतालीस',
  'छयालीस',
  'सतचालीस',
  'अठचालीस',
  'उनन्चास',
  'पचास',
  'एकाउन्न',
  'बाउन्न',
  'त्रिपन्न',
  'चउन्न',
  'पचपन्न',
  'छपन्न',
  'सन्ताउन्न',
  'अन्ठाउन्न',
  'उनन्साठी',
  'साठी',
  'एकसट्ठी',
  'बयसट्ठी',
  'त्रिसट्ठी',
  'चौसट्ठी',
  'पैँसट्ठी',
  'छयसट्ठी',
  'सतसट्ठी',
  'अठसट्ठी',
  'उनन्सत्तरी',
  'सत्तरी',
  'एकहत्तर',
  'बहत्तर',
  'त्रिहत्तर',
  'चौहत्तर',
  'पचहत्तर',
  'छयहत्तर',
  'सतहत्तर',
  'अठहत्तर',
  'उनासी',
  'असी',
  'एकासी',
  'बयासी',
  'त्रियासी',
  'चौरासी',
  'पचासी',
  'छयासी',
  'सतासी',
  'अठासी',
  'उनान्नब्बे',
  'नब्बे',
  'एकानब्बे',
  'बयानब्बे',
  'त्रियानब्बे',
  'चौरानब्बे',
  'पन्चानब्बे',
  'छयानब्बे',
  'सन्तानब्बे',
  'अन्ठानब्बे',
  'उनान्सय',
] as const;

function en99(n: number): string {
  if (n < 20) {
    return EN_ONES[n]!;
  }
  return n % 10 === 0 ? EN_TENS[n / 10]! : `${EN_TENS[Math.floor(n / 10)]}-${EN_ONES[n % 10]}`;
}

/** Up to 999: "two hundred and five". */
function en999(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds === 0) {
    return en99(rest);
  }
  return rest === 0 ? `${EN_ONES[hundreds]} hundred` : `${EN_ONES[hundreds]} hundred and ${en99(rest)}`;
}

function ne999(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const parts = [hundreds > 0 ? `${NE_0_99[hundreds]} सय` : '', rest > 0 ? NE_0_99[rest]! : ''];
  return parts.filter(Boolean).join(' ');
}

/** A whole number in words. English groups by crore recursively; Nepali goes up to खर्ब (10¹¹), then repeats. */
export function numberInWords(value: bigint, locale: 'en' | 'ne'): string {
  if (value < 0n) {
    return `${locale === 'ne' ? 'ऋण' : 'minus'} ${numberInWords(-value, locale)}`;
  }
  if (value === 0n) {
    return locale === 'ne' ? NE_0_99[0] : EN_ONES[0]!;
  }
  if (locale === 'en') {
    const crore = value / 10_000_000n;
    const lakh = Number((value / 100_000n) % 100n);
    const thousand = Number((value / 1000n) % 100n);
    const rest = Number(value % 1000n);
    const parts = [
      crore > 0n ? `${numberInWords(crore, 'en')} crore` : '',
      lakh > 0 ? `${en99(lakh)} lakh` : '',
      thousand > 0 ? `${en99(thousand)} thousand` : '',
      rest > 0 ? en999(rest) : '',
    ];
    return parts.filter(Boolean).join(' ');
  }
  const kharba = value / 100_000_000_000n;
  const units: Array<[bigint, bigint, string]> = [
    [1_000_000_000n, 100n, 'अर्ब'],
    [10_000_000n, 100n, 'करोड'],
    [100_000n, 100n, 'लाख'],
    [1000n, 100n, 'हजार'],
  ];
  const parts = [kharba > 0n ? `${numberInWords(kharba, 'ne')} खर्ब` : ''];
  for (const [size, modulo, word] of units) {
    const count = Number((value / size) % modulo);
    if (count > 0) {
      parts.push(`${NE_0_99[count]} ${word}`);
    }
  }
  const rest = Number(value % 1000n);
  if (rest > 0) {
    parts.push(ne999(rest));
  }
  return parts.filter(Boolean).join(' ');
}

const NAMES: Record<string, { en: [string, string]; ne: [string, string] }> = {
  NPR: { en: ['Rupees', 'paisa'], ne: ['रुपैयाँ', 'पैसा'] },
  INR: { en: ['Indian rupees', 'paise'], ne: ['भारतीय रुपैयाँ', 'पैसा'] },
  USD: { en: ['US dollars', 'cents'], ne: ['अमेरिकी डलर', 'सेन्ट'] },
};

/**
 * An amount in words for an invoice: `Rupees one lakh twelve thousand four hundred and thirty and fifty
 * paisa only`, `रुपैयाँ एक लाख बाह्र हजार चार सय तीस र पचास पैसा मात्र`.
 */
export function amountInWords(minor: bigint, currency: string, locale: 'en' | 'ne'): string {
  const digits = minorDigits(currency);
  const scale = 10n ** BigInt(digits);
  const negative = minor < 0n;
  const absolute = negative ? -minor : minor;
  const whole = absolute / scale;
  const fraction = absolute % scale;
  const [major, minorName] = NAMES[currency]?.[locale] ?? [currency, locale === 'ne' ? 'अंश' : 'hundredths'];
  const sign = negative ? (locale === 'ne' ? 'ऋण ' : 'minus ') : '';
  const fractionPart = fraction > 0n ? (locale === 'ne' ? ` र ${numberInWords(fraction, 'ne')} ${minorName}` : ` and ${numberInWords(fraction, 'en')} ${minorName}`) : '';
  return `${sign}${major} ${numberInWords(whole, locale)}${fractionPart} ${locale === 'ne' ? 'मात्र' : 'only'}`;
}
