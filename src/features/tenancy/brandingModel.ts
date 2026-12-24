import * as z from 'zod';

// White-label branding (Unit 7.4): the group's logo, its colour and an invoice footer. Pure and shared by the
// settings form (browser) and the service, so both apply the same rules.

export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const LOGO_MAX_BYTES = 1024 * 1024;
export const INVOICE_FOOTER_MAX = 500;
/** The brand colour is printed as text (the hotel's name) on white paper, so it must read like body text. */
export const MIN_CONTRAST_ON_WHITE = 4.5;

const HEX = /^#[0-9a-f]{6}$/i;

/** WCAG relative luminance of a `#rrggbb` colour. */
function luminance(hex: string) {
  const channel = (i: number) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** The contrast ratio of a `#rrggbb` colour against white, from 1 (white) to 21 (black). */
export function contrastOnWhite(hex: string): number {
  return 1.05 / (luminance(hex) + 0.05);
}

export function isPrintableColor(hex: string): boolean {
  return HEX.test(hex) && contrastOnWhite(hex) >= MIN_CONTRAST_ON_WHITE;
}

const blankToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);

/** The whole branding, saved at once. A null field removes it. */
export const BrandingInput = z.object({
  logoKey: z.string().max(300).nullable(),
  primaryColor: z.preprocess(
    blankToNull,
    z.string().trim().toLowerCase().regex(HEX, 'format').refine(isPrintableColor, 'contrast').nullable(),
  ),
  invoiceFooter: z.preprocess(blankToNull, z.string().trim().max(INVOICE_FOOTER_MAX).nullable()),
});
export type BrandingData = z.infer<typeof BrandingInput>;

export const LogoUploadInput = z.object({
  contentType: z.enum(LOGO_TYPES),
  bytes: z.number().int().min(1).max(LOGO_MAX_BYTES),
});

/** What the settings page shows. */
export type BrandingView = {
  logoUrl: string | null;
  primaryColor: string | null;
  invoiceFooter: string | null;
  storage: boolean;
};

/** The branding a printed document uses: the logo already inlined, so a PDF renderer needs no network. */
export type PrintBranding = {
  logoDataUri: string | null;
  primaryColor: string | null;
  footer: string | null;
};

export const NO_PRINT_BRANDING: PrintBranding = { logoDataUri: null, primaryColor: null, footer: null };
