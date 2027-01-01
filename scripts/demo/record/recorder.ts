// Records StayFlo screens for the sales videos (docs/sales/video-series.md §9): signs a demo user in through
// Clerk's testing mode, runs the app in dark mode, shows a pointer (headless Chrome draws none),
// moves and types at a human pace, and saves each scene as its own MP4 from Chrome's screencast at twice
// the screen's resolution, so a vertical crop can zoom in and stay sharp. Needs ffmpeg with libx264.

import type { Browser, BrowserContext, CDPSession, Locator, Page } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { clerk, clerkSetup } from '@clerk/testing/playwright';
import { chromium } from '@playwright/test';
import { emailOf } from '../clerk';

for (const file of ['.env', '.env.local']) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}

const BASE_URL = process.env.DEMO_BASE_URL || 'http://localhost:3100';
const SLUG = process.env.DEMO_SLUG || 'himali-aangan';
const OUT_DIR = path.resolve(process.env.DEMO_OUT_DIR || 'docs/sales/video/clips');
const FPS = 30;

export type Session = { browser: Browser; context: BrowserContext; page: Page };

/** Draws a pointer that follows the mouse, and a ring on each click, so viewers see what is pressed. */
const POINTER_SCRIPT = `
(() => {
  if (window.__demoPointer) return;
  window.__demoPointer = true;
  const add = () => {
    const dot = document.createElement('div');
    dot.id = 'demo-pointer';
    dot.style.cssText = 'position:fixed;left:0;top:0;width:22px;height:22px;margin:-3px 0 0 -3px;z-index:2147483647;pointer-events:none;opacity:0;transition:transform 60ms linear;';
    dot.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2 L3 18 L7.5 14 L10.5 20.5 L13 19.4 L10.2 13 L16 13 Z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    document.body.appendChild(dot);
    document.addEventListener('mousemove', e => { dot.style.opacity = '1'; dot.style.transform = 'translate(' + e.clientX + 'px,' + e.clientY + 'px)'; }, true);
    document.addEventListener('mousedown', e => {
      const ring = document.createElement('div');
      ring.style.cssText = 'position:fixed;left:' + (e.clientX - 18) + 'px;top:' + (e.clientY - 18) + 'px;width:36px;height:36px;border-radius:50%;border:2px solid rgba(255,255,255,.9);z-index:2147483646;pointer-events:none;transition:transform 400ms ease-out,opacity 400ms ease-out;';
      document.body.appendChild(ring);
      requestAnimationFrame(() => { ring.style.transform = 'scale(1.8)'; ring.style.opacity = '0'; });
      setTimeout(() => ring.remove(), 450);
    }, true);
  };
  if (document.body) add(); else document.addEventListener('DOMContentLoaded', add);
})();
`;

/** Opens a browser signed in as one of the demo staff, in the demo group, ready to record. */
export async function open(options: { user: string; width?: number; height?: number; scale?: number; locale?: 'ne' | 'en'; mobile?: boolean }): Promise<Session> {
  await clerkSetup({ publishableKey: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY, secretKey: process.env.CLERK_SECRET_KEY });
  // Without the flag, Chrome's screencast sends frames at CSS pixels whatever the device scale factor
  const browser = await chromium.launch({ args: [`--force-device-scale-factor=${options.scale ?? 2}`] });
  const context = await browser.newContext({
    baseURL: BASE_URL,
    viewport: { width: options.width ?? 1440, height: options.height ?? 900 },
    deviceScaleFactor: options.scale ?? 2,
    colorScheme: 'dark',
    locale: options.locale === 'ne' ? 'ne-NP' : 'en-US',
    timezoneId: 'Asia/Kathmandu',
    isMobile: options.mobile ?? false,
    hasTouch: options.mobile ?? false,
  });
  await context.addInitScript(() => window.localStorage.setItem('theme', 'dark'));
  await context.addInitScript(POINTER_SCRIPT);
  const page = await context.newPage();
  // The home page doesn't load Clerk; the sign-in page does
  await page.goto('/en/sign-in');
  await clerk.signIn({ page, emailAddress: emailOf(options.user) });
  const orgId = await fetchOrgId();
  await page.evaluate(id => (window as unknown as { Clerk: { setActive: (p: { organization: string }) => Promise<void> } }).Clerk.setActive({ organization: id }), orgId);
  return { browser, context, page };
}

async function fetchOrgId() {
  const response = await fetch('https://api.clerk.com/v1/organizations?query=Thapa%20Hospitality&limit=5', { headers: { Authorization: `Bearer ${process.env.CLERK_SECRET_KEY}` } });
  const json = await response.json() as { data: { id: string; name: string }[] };
  const org = json.data.find(o => o.name === 'Thapa Hospitality');
  if (!org) {
    throw new Error('Run `npx tsx scripts/demo/clerk.ts` first');
  }
  return org.id;
}

export const url = (locale: 'ne' | 'en', rest: string) => `/${locale}/dashboard/${SLUG}${rest}`;

/** Waits for the page to settle: network quiet and fonts loaded. */
export async function settle(page: Page, ms = 600) {
  // Capped: some pages keep a connection open, so the network never goes quiet
  await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(ms);
}

let mouse = { x: 720, y: 450 };

/** Moves the pointer to an element along a smooth path, then pauses briefly. */
export async function pointAt(page: Page, target: Locator, pauseMs = 250) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) {
    throw new Error('target not visible');
  }
  const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const steps = Math.max(12, Math.round(Math.hypot(to.x - mouse.x, to.y - mouse.y) / 18));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const ease = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    await page.mouse.move(mouse.x + (to.x - mouse.x) * ease, mouse.y + (to.y - mouse.y) * ease);
    await page.waitForTimeout(12);
  }
  mouse = to;
  await page.waitForTimeout(pauseMs);
}

export async function click(page: Page, target: Locator, pauseMs = 700) {
  await pointAt(page, target);
  await page.mouse.down();
  await page.waitForTimeout(90);
  await page.mouse.up();
  await page.waitForTimeout(pauseMs);
}

/** Scrolls smoothly by `dy` pixels over about a second. */
export async function scroll(page: Page, dy: number, ms = 1200) {
  const steps = Math.round(ms / 16);
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, dy / steps);
    await page.waitForTimeout(16);
  }
}

/** Starts recording the page; `stop()` writes `<name>.mp4` into the clips folder and returns its path. */
/** `stop({ cutAt, hold })` ends the clip at `cutAt` (ms since the epoch) and holds the frame before it `hold` seconds. */
type Stop = (options?: { cutAt?: number; hold?: number }) => Promise<string>;

export async function record(page: Page, name: string): Promise<{ stop: Stop }> {
  const frames = path.join(OUT_DIR, '.frames', name);
  rmSync(frames, { recursive: true, force: true });
  mkdirSync(frames, { recursive: true });
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const viewport = page.viewportSize()!;
  const scale = await page.evaluate(() => window.devicePixelRatio);
  const shots: { file: string; at: number }[] = [];
  // Chrome's frame clock minus ours, from the first frame: still screens send no frames, so the end needs it
  let clockOffset = 0;
  cdp.on('Page.screencastFrame', async (frame) => {
    const file = path.join(frames, `${String(shots.length).padStart(6, '0')}.jpg`);
    writeFileSync(file, Buffer.from(frame.data, 'base64'));
    const at = frame.metadata.timestamp ?? Date.now() / 1000;
    if (shots.length === 0) {
      clockOffset = at - Date.now() / 1000;
    }
    shots.push({ file, at });
    await cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, maxWidth: viewport.width * scale, maxHeight: viewport.height * scale, everyNthFrame: 1 });

  return {
    stop: async (options = {}) => {
      await page.waitForTimeout(300);
      await cdp.send('Page.stopScreencast');
      await cdp.detach().catch(() => {});
      if (shots.length === 0) {
        throw new Error(`no frames recorded for ${name}`);
      }
      // Chrome sends a frame only when the screen changes: hold each one until the next (Chrome's own clock)
      // The last frame holds until stop() was called
      if (options.cutAt !== undefined) {
        const cut = options.cutAt / 1000 + clockOffset;
        while (shots.length > 1 && shots.at(-1)!.at >= cut) {
          shots.pop();
        }
      }
      const lastHold = options.cutAt !== undefined
        ? options.hold ?? 1
        : Math.max(0.1, Date.now() / 1000 + clockOffset - 0.3 - shots.at(-1)!.at);
      const list = shots.map((shot, i) => {
        const next = shots[i + 1]?.at;
        // Exact durations: Chrome can send frames faster than FPS, and rounding each up would push the end past `-t`
        return `file '${shot.file}'\nduration ${(next === undefined ? lastHold : Math.max(0.001, next - shot.at)).toFixed(4)}`;
      });
      list.push(`file '${shots.at(-1)!.file}'`);
      const total = shots.at(-1)!.at - shots[0]!.at + lastHold;
      const listFile = path.join(frames, 'frames.txt');
      writeFileSync(listFile, list.join('\n'));
      const out = path.join(OUT_DIR, `${name}.mp4`);
      execFileSync('ffmpeg', [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        listFile,
        '-t',
        total.toFixed(3),
        '-vf',
        `fps=${FPS},scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p`,
        '-c:v',
        'libx264',
        '-preset',
        'slow',
        '-crf',
        '16',
        '-movflags',
        '+faststart',
        out,
      ]);
      rmSync(frames, { recursive: true, force: true });
      console.log(`  saved ${out} (${total.toFixed(1)} s)`);
      return out;
    },
  };
}
