import { chromium } from 'playwright-core';
import { loadWorkerEnv } from '@/libs/WorkerEnv';
import 'server-only';

// Invoice PDFs (Unit 4.8): the print view's HTML, printed by headless Chromium (playwright-core), so the
// PDF and the browser print are the same document. The worker image needs Chromium
// (`npx playwright install chromium`, or PDF_CHROMIUM_PATH) and a system font with Devanagari (e.g. the
// `fonts-noto-core` package), which the document's system-ui stack falls back to for Nepali.

/** Prints a self-contained HTML document to an A4 PDF. */
export async function htmlToPdf(html: string): Promise<Uint8Array> {
  const browser = await chromium.launch({ executablePath: loadWorkerEnv().PDF_CHROMIUM_PATH });
  try {
    const page = await browser.newPage();
    // The document has no external resources: nothing to wait for beyond its own parse
    await page.setContent(html, { waitUntil: 'load' });
    return await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
  } finally {
    await browser.close();
  }
}
