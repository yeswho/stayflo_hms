// Makes an episode of "थापा सरको होटल" as a landscape 1920×1080 video (docs/sales/video-series.md §7). The shot
// prompts, lines and captions are read from that doc, so editing the doc changes the video; what the doc can't
// say (who is in each shot, the part of each clip to use, the StayFlo screens) is in episodes.ts.
//
//   npx tsx scripts/demo/video/episode.ts 3 preview          # grey placeholders for AI shots not made yet
//   npx tsx scripts/demo/video/episode.ts 3 build            # the finished cut
//   … build --mute                                           # the same, without the clips' own sound
//   npx tsx scripts/demo/video/episode.ts 3 characters --go  # character and set sheets (fal.ai, ~$1)
//   npx tsx scripts/demo/video/episode.ts 3 keyframes --go   # one still per AI shot (~$2)
//   npx tsx scripts/demo/video/episode.ts 3 shots --go       # animate each still (~$12)
//
// The AI shots usually come from the Gemini app (docs/sales/video/epN/gemini-prompts.md): put them in
// docs/sales/video/epN/shots/ as N.1.mp4, N.2.mp4 …, and set the part of each to use in episodes.ts. Vertical
// clips sit in the middle of the frame with a blurred copy of themselves filling the sides; 16:9 clips fill it.
// Bikash's voice for the StayFlo screens goes in epN/voice/ (see voiceFor). Character sheets are shared: an
// episode without its own sheets/ uses Episode 3's. Add shot ids to redo only those (keyframes 3.3 3.6 --go).

import type { Browser } from '@playwright/test';
import type { Cast, ScreenPart } from './episodes';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { EPISODES } from './episodes';
import { download, hasKey, run } from './fal';

const DOC = 'docs/sales/video-series.md';
const N = Number(process.argv[2]);
const CONFIG = EPISODES[N];
if (!CONFIG) {
  throw new Error(`usage: episode.ts <episode number> <stage>; episodes set up: ${Object.keys(EPISODES).join(', ')}`);
}
const OUT = path.resolve(`docs/sales/video/ep${N}`);
/** Shared files (sheets, the tea cup): this episode's own, else Episode 3's. */
const shared = (...parts: string[]) => [path.join(OUT, ...parts), path.resolve('docs/sales/video/ep3', ...parts)].find(existsSync);
const CLIPS = path.resolve('docs/sales/video/clips');
const W = 1920;
const H = 1080;
// The StayFlo screen (16:10, as recorded) sits at the top; the band under it carries the subtitles
const SCREEN_W = 1472;
const SCREEN_H = 920;
const FPS = 30;
const IMAGE_MODEL = 'fal-ai/nano-banana-pro';
const VIDEO_MODEL = 'kling/v4/image-to-video';

// ---------------------------------------------------------------------------------------------------------
// The script, from the doc

type Line = { speaker: string; text: string };
type AiShot = { kind: 'ai'; id: string; start: number; end: number; prompt: string; lines: Line[]; titles: string[]; cast: Cast[]; set: boolean; sepia: boolean; endPrompt?: string };

const doc = readFileSync(DOC, 'utf8');
const between = (from: string, to: string) => {
  const i = doc.indexOf(from);
  if (i < 0) {
    throw new Error(`${DOC}: "${from}" not found`);
  }
  return doc.slice(i, doc.indexOf(to, i + from.length));
};
const codeAfter = (heading: string) => {
  const section = doc.slice(doc.indexOf(heading));
  return section.slice(section.indexOf('```') + 3, section.indexOf('```', section.indexOf('```') + 3)).trim();
};
const STYLE = codeAfter('### Style block');
const AVOID = codeAfter('### Things to avoid');
const character = (name: string) => {
  const block = doc.slice(doc.indexOf(`CHARACTER — ${name}`));
  return block.slice(0, block.indexOf('```')).trim();
};
const CHARACTERS: Record<Cast, string> = { thapa: character('MR. THAPA'), bikash: character('BIKASH'), maya: character('MAYA') };
const DESK = (() => {
  const block = doc.slice(doc.indexOf('THE NIGHT AUDITOR\'S COMPUTER / DESK'));
  return block.slice(0, block.indexOf('\n\n')).replace(/\s+/g, ' ').trim();
})();

const EPISODE = between(`### Episode ${N}:`, `### Episode ${N + 1}:`);
const HOOK = /\*\*Hook text:\*\* (.+?) \*\(/.exec(EPISODE)![1]!;
const SPEAKERS: Record<string, string> = { 'Bikash': 'बिकाश', 'Thapa': 'थापा सर', 'Thapa (on phone)': 'थापा सर (फोनमा)', 'Maya': 'माया दिदी', 'Narrator': '' };
const seconds = (range: string) => range.split(/[–-]/).map(n => Number(n.trim())) as [number, number];

const aiShots: AiShot[] = [...EPISODE.matchAll(new RegExp(`\\*\\*(${N}\\.\\d+b?) · ([\\d–-]+) s[^*]*\\*\\*\\n([\\s\\S]*?)(?=\\n\\*\\*|\\n\\| Time|\\n---)`, 'g'))].map(([, id, range, body]) => {
  const [start, end] = seconds(range!);
  const prompt = /- \*\*Prompt:\*\* (.+)/.exec(body!)?.[1]?.trim() ?? '';
  const lines = [...body!.matchAll(/\*([^*:]+):\* "([^"]+)"/g)].map(([, speaker, text]) => ({ speaker: SPEAKERS[speaker!.trim()] ?? speaker!.trim(), text: text! }));
  const onScreen = /- \*\*On screen:\*\* (.+)/.exec(body!)?.[1] ?? '';
  const titles = onScreen.replace(/\*\([^)]*\)\*/g, '').split(' · ').map(t => t.trim()).filter(t => t && !t.includes('ding')).map(t => (t === 'hook text' ? HOOK : t));
  const extras = CONFIG.extras[id!] ?? { cast: [] };
  return { kind: 'ai', id: id!, start, end, prompt, lines, titles, cast: extras.cast, set: extras.set ?? false, sepia: extras.sepia ?? false, endPrompt: extras.endPrompt };
});
if (aiShots.length !== CONFIG.shots) {
  throw new Error(`expected ${CONFIG.shots} AI shots in Episode ${N}, read ${aiShots.length}`);
}

/** The StayFlo half: the doc's table rows give the captions; episodes.ts the clips and Bikash's words. */
const captions = [...EPISODE.matchAll(/^\| [\d–-]+ s \| .+? \| (.+?) \| .+ \|$/gm)].map(m => m[1]!.trim());
const screen: ScreenPart[] = CONFIG.screens(captions);
const STAYFLO_START = Number(/\*\*StayFlo \((\d+)–/.exec(EPISODE)?.[1] ?? 36);

// ---------------------------------------------------------------------------------------------------------
// What fal made so far

type Manifest = { sheets: Record<string, string>; keyframes: Record<string, string>; endFrames: Record<string, string>; shots: Record<string, string> };
const MANIFEST = path.join(OUT, 'manifest.json');
const manifest: Manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : { sheets: {}, keyframes: {}, endFrames: {}, shots: {} };
const save = () => writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
const dir = (...parts: string[]) => {
  const d = path.join(OUT, ...parts);
  mkdirSync(d, { recursive: true });
  return d;
};
type Images = { images: { url: string }[] };

async function makeImage(prompt: string, refs: string[], aspect: string, file: string, label: string) {
  const input = { prompt, aspect_ratio: aspect, resolution: '2K', num_images: 1, output_format: 'png' };
  const out = refs.length > 0
    ? await run<Images>(`${IMAGE_MODEL}/edit`, { ...input, image_urls: refs }, label)
    : await run<Images>(IMAGE_MODEL, input, label);
  const url = out.images[0]!.url;
  await download(url, file);
  return url;
}

const SHEETS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(CHARACTERS).map(([key, text]) => [key, `${STYLE}\n\n${text}\n\nCharacter reference sheet on a plain light grey background: the same character shown full body from the front, from the side and from the back, plus three head close-ups (calm, worried, delighted). Consistent design in every view. No text or labels.\n\nAvoid: ${AVOID}`])),
  set: `${STYLE}\n\nSet reference: the hotel's small front lobby at night, seen from the guest side. ${DESK} Behind the desk a key board with brass hooks, a wall clock, a framed picture of the Himalaya, marigold garland over the door. No people. No text.\n\nAvoid: ${AVOID}`,
};

async function characters(only: string[]) {
  for (const [key, prompt] of Object.entries(SHEETS)) {
    if (only.length > 0 ? !only.includes(key) : manifest.sheets[key]) {
      continue;
    }
    manifest.sheets[key] = await makeImage(prompt, [], key === 'set' ? '9:16' : '16:9', path.join(dir('sheets'), `${key}.png`), `sheet ${key}`);
    save();
  }
}

const refsFor = (shot: AiShot) => [...shot.cast.map(c => manifest.sheets[c]!), ...(shot.set ? [manifest.sheets.set!] : [])];

async function keyframes(only: string[]) {
  for (const shot of aiShots) {
    if (only.length > 0 ? !only.includes(shot.id) : manifest.keyframes[shot.id]) {
      continue;
    }
    const missing = [...shot.cast, ...(shot.set ? ['set'] : [])].filter(k => !manifest.sheets[k]);
    if (missing.length > 0) {
      throw new Error(`shot ${shot.id} needs the ${missing.join(', ')} sheet: run characters first`);
    }
    const intro = shot.cast.length > 0 || shot.set ? 'The attached images are references: keep every character and the hotel set exactly as designed there.\n\n' : '';
    const prompt = `${STYLE}\n\n${intro}The opening frame of this shot, as a single vertical 9:16 still: ${shot.prompt}\n\nAvoid: ${AVOID}`;
    manifest.keyframes[shot.id] = await makeImage(prompt, refsFor(shot), '9:16', path.join(dir('keyframes'), `${shot.id}.png`), `keyframe ${shot.id}`);
    if (shot.endPrompt) {
      manifest.endFrames[shot.id] = await makeImage(`${STYLE}\n\n${intro}A single vertical 9:16 still: ${shot.endPrompt}\n\nAvoid: ${AVOID}`, refsFor(shot), '9:16', path.join(dir('keyframes'), `${shot.id}-end.png`), `end frame ${shot.id}`);
    }
    save();
  }
}

const requested = (shot: AiShot) => Math.min(30, Math.max(3, Math.ceil(shot.end - shot.start)));

async function shots(only: string[]) {
  for (const shot of aiShots) {
    if (only.length > 0 ? !only.includes(shot.id) : manifest.shots[shot.id]) {
      continue;
    }
    if (!manifest.keyframes[shot.id]) {
      throw new Error(`shot ${shot.id} has no keyframe yet: run keyframes first`);
    }
    const input: Record<string, unknown> = {
      start_image_url: manifest.keyframes[shot.id],
      prompt: `${shot.prompt} Bouncy, snappy, comedic game-skit animation; keep the characters' design exactly as in the image. No text appears.`,
      duration: requested(shot),
      resolution: '1080p',
    };
    if (manifest.endFrames[shot.id]) {
      input.end_image_url = manifest.endFrames[shot.id];
    }
    const out = await run<{ video: { url: string } }>(VIDEO_MODEL, input, `shot ${shot.id} (${requested(shot)} s)`);
    manifest.shots[shot.id] = out.video.url;
    await download(out.video.url, path.join(dir('shots'), `${shot.id}.mp4`));
    save();
  }
}

// ---------------------------------------------------------------------------------------------------------
// Captions and cards, drawn by Chrome (it shapes Devanagari properly; this ffmpeg has no text filters)

const FONT = '"Kohinoor Devanagari", "Devanagari Sangam MN", sans-serif';
const page = (body: string, background = 'transparent') => `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  html, body { margin: 0; width: ${W}px; height: ${H}px; background: ${background}; font-family: ${FONT}; overflow: hidden; }
  .sub { position: absolute; left: 160px; right: 160px; bottom: 56px; text-align: center; }
  .sub .who { display: inline-block; font-size: 28px; font-weight: 600; color: #FFD36E; margin-bottom: 4px; text-shadow: 0 2px 6px rgba(0,0,0,.9); }
  .sub .say { font-size: 46px; line-height: 1.4; font-weight: 700; color: #fff; -webkit-text-stroke: 6px rgba(0,0,0,.85); paint-order: stroke fill; }
  .sub.narrator .say { font-size: 42px; font-weight: 600; }
  .title { position: absolute; left: 200px; right: 200px; top: 48px; text-align: center; }
  .title span { display: inline-block; background: #fff; color: #18181B; font-size: 40px; font-weight: 700; line-height: 1.4; padding: 10px 26px; border-radius: 14px; }
  .band { position: absolute; left: 0; right: 0; top: ${SCREEN_H}px; bottom: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; padding: 0 120px; text-align: center; }
  .band .topic { font-size: 26px; font-weight: 600; color: #FFD36E; line-height: 1.3; }
  .band .doing { font-size: 40px; font-weight: 700; color: #fff; line-height: 1.35; }
  .brand { position: absolute; right: 40px; bottom: 26px; color: rgba(255,255,255,.55); font-family: -apple-system, "Helvetica Neue", sans-serif; font-size: 24px; font-weight: 600; letter-spacing: .02em; }
  .placeholder { position: absolute; inset: 0; background: #2A2A30; color: #D4D4D8; display: flex; flex-direction: column; justify-content: center; padding: 90px 240px; box-sizing: border-box; }
  .placeholder b { font-family: -apple-system, sans-serif; font-size: 56px; color: #fff; margin-bottom: 24px; }
  .placeholder p { font-family: -apple-system, sans-serif; font-size: 30px; line-height: 1.5; margin: 0; }
  .end { position: absolute; inset: 0; background: #E7E3DC; color: #1C1A17; display: flex; flex-direction: column; align-items: flex-start; justify-content: center; padding-left: 180px; }
  .end .logo { font-family: -apple-system, "Helvetica Neue", sans-serif; font-size: 120px; font-weight: 700; letter-spacing: -.02em; }
  .end .tag { font-size: 56px; font-weight: 700; margin: 6px 0 80px; }
  .end .demo { font-size: 42px; font-weight: 600; }
  .end .who { font-family: -apple-system, "Helvetica Neue", sans-serif; font-size: 40px; margin-top: 14px; font-variant-numeric: tabular-nums; }
  .end img { position: absolute; right: 180px; top: 50%; transform: translateY(-50%); width: 520px; border-radius: 28px; }
</style></head><body>${body}</body></html>`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

let browser: Browser | null = null;
async function render(html: string, file: string) {
  browser ??= await chromium.launch();
  const tab = await browser.newPage({ viewport: { width: W, height: H } });
  await tab.setContent(html);
  await tab.evaluate(() => document.fonts.ready);
  await tab.screenshot({ path: file, omitBackground: true });
  await tab.close();
}

/** The end card's contact line, from the doc. */
const END = between('## 8. The end card', '## 9.');
const endLines = END.slice(END.indexOf('```') + 3, END.indexOf('```', END.indexOf('```') + 3)).trim().split('\n').filter(Boolean);

// ---------------------------------------------------------------------------------------------------------
// The cut

const ff = (args: string[]) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
const VIDEO = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(FPS)];
// Every segment carries the same audio format, so they join without re-encoding
const AUDIO = ['-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2'];
const SILENCE = ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'];
const MUTE = process.argv.includes('--mute');

const CUTS = CONFIG.cuts;
const SEPIA = 'colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131:0';
const duration = (file: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim());

async function aiSegment(shot: AiShot, file: string, placeholders: boolean) {
  const video = path.join(OUT, 'shots', `${shot.id}.mp4`);
  const cut: [number, number] = (existsSync(video) ? CUTS[shot.id] : undefined) ?? [0, shot.end - shot.start];
  const len = cut[1] - cut[0];
  const work = dir('build', 'cards');
  // Lines share the shot's time evenly; titles stay up the whole shot
  const overlays = shot.lines.map((_, i) => path.join(work, `${shot.id}-line${i}.png`));
  const titleCard = shot.titles.length > 0 ? path.join(work, `${shot.id}-title.png`) : null;
  if (titleCard) {
    await render(page(`<div class="title">${shot.titles.map(t => `<span>${esc(t)}</span>`).join('<br><br>')}</div>`), titleCard);
  }
  for (const [i, line] of shot.lines.entries()) {
    await render(page(`<div class="sub ${line.speaker ? '' : 'narrator'}">${line.speaker ? `<div class="who">${esc(line.speaker)}</div><br>` : ''}<div class="say">${esc(line.text)}</div></div>`), overlays[i]!);
  }

  const inputs: string[] = [];
  const hasAudio = existsSync(video) && !MUTE;
  if (existsSync(video)) {
    inputs.push('-ss', cut[0].toFixed(2), '-i', video);
  } else if (placeholders) {
    const card = path.join(work, `${shot.id}-placeholder.png`);
    await render(page(`<div class="placeholder"><b>AI shot ${shot.id}</b><p>${esc(shot.prompt)}</p></div>`, '#2A2A30'), card);
    inputs.push('-loop', '1', '-framerate', String(FPS), '-i', card);
  } else {
    throw new Error(`shot ${shot.id} has no video yet: run shots first, or preview`);
  }
  // The clip full height in the middle; the same clip, blurred and dimmed, fills the sides
  const fill = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=40:2,eq=brightness=-0.15:saturation=0.8`;
  const fit = `scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos`;
  let graph = `[0:v]split[bg][fg];[bg]${fill}[b];[fg]${fit}[f];[b][f]overlay=(W-w)/2:(H-h)/2,fps=${FPS},setsar=1${shot.sepia ? `,${SEPIA}` : ''}[v0]`;
  let last = 'v0';
  const all = [...(titleCard ? [{ card: titleCard, from: 0, to: len }] : []), ...overlays.map((card, i) => ({ card, from: (len / overlays.length) * i, to: (len / overlays.length) * (i + 1) }))];
  all.forEach(({ card, from, to }, i) => {
    inputs.push('-loop', '1', '-i', card);
    graph += `;[${last}][${i + 1}:v]overlay=0:0:enable='between(t,${from.toFixed(2)},${to.toFixed(2)})'[v${i + 1}]`;
    last = `v${i + 1}`;
  });
  const audioInput = all.length + 1;
  // A short fade at each end so cuts between clips don't click
  const audio = hasAudio
    ? ['-filter_complex', `${graph};[0:a]afade=t=in:d=0.08,afade=t=out:st=${(len - 0.15).toFixed(2)}:d=0.15[a]`, '-map', `[${last}]`, '-map', '[a]']
    : ['-filter_complex', graph, '-map', `[${last}]`, '-map', `${audioInput}:a`];
  ff([...inputs, ...(hasAudio ? [] : SILENCE), ...audio, '-t', len.toFixed(3), ...VIDEO, ...AUDIO, file]);
}

/**
 * Bikash's voice for one StayFlo scene, from voice/screenN.* or, for a scene too long for one 8-second AI clip,
 * voice/screenNa.* then screenNb.*. Audio or video files both work (a Gemini video's sound is used, its picture
 * dropped). Silence at each end is trimmed, so the speech starts with the scene.
 */
function voiceFor(index: number) {
  const find = (name: string) => ['wav', 'mp3', 'm4a', 'mp4', 'mov'].map(ext => path.join(OUT, 'voice', `${name}.${ext}`)).find(existsSync);
  const n = index + 1;
  const whole = find(`screen${n}`);
  const parts = whole ? [whole] : [find(`screen${n}a`), find(`screen${n}b`)].filter((f): f is string => Boolean(f));
  if (parts.length === 0) {
    return undefined;
  }
  const out = path.join(dir('build'), `voice${n}.wav`);
  const trim = 'silenceremove=start_periods=1:start_threshold=-40dB:start_silence=0.05';
  const inputs = parts.flatMap(file => ['-i', file]);
  const each = parts.map((_, i) => `[${i}:a]aresample=48000,aformat=channel_layouts=stereo,${trim},areverse,${trim},areverse${i < parts.length - 1 ? ',apad=pad_dur=0.3' : ''}[p${i}]`).join(';');
  ff([...inputs, '-filter_complex', `${each};${parts.map((_, i) => `[p${i}]`).join('')}concat=n=${parts.length}:v=0:a=1[a]`, '-map', '[a]', out]);
  return out;
}

async function screenSegment(part: ScreenPart, index: number, file: string) {
  const work = dir('build', 'cards');
  const clip = path.join(CLIPS, `${part.clip}.mp4`);
  const clipLength = (duration(clip) - part.skip) / part.speed;
  const voice = MUTE ? undefined : voiceFor(index);
  const LEAD = 0.25;
  const voiceLength = voice ? duration(voice) : 0;
  const len = Math.max(clipLength, voice ? LEAD + voiceLength + 0.4 : 0);
  // Without a voice, each note shows from its moment in the clip; with one, notes share his speech by length
  const weights = part.notes.map(note => note.text.length);
  const total = weights.reduce((a, b) => a + b, 0);
  const starts = voice
    ? weights.map((_, i) => (i === 0 ? 0 : LEAD + (voiceLength * weights.slice(0, i).reduce((a, b) => a + b, 0)) / total))
    : part.notes.map(note => Math.max(0, (note.at - part.skip) / part.speed));
  const bands = await Promise.all(part.notes.map(async (note, i) => {
    const band = path.join(work, `screen${index}-${i}.png`);
    await render(page(`<div class="band"><div class="topic">${esc(part.caption)}</div><div class="doing">${esc(note.text)}</div></div><div class="brand">StayFlo</div>`), band);
    return { band, from: starts[i]!, to: starts[i + 1] ?? len };
  }));
  const frame = part.phone
    ? `scale=-2:${SCREEN_H}:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:0:color=#0B0B0C`
    : `scale=${SCREEN_W}:${SCREEN_H}:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:0:color=#0B0B0C`;
  const hold = len > clipLength ? `,tpad=stop_mode=clone:stop_duration=${(len - clipLength + 0.1).toFixed(2)}` : '';
  let graph = `[0:v]setpts=PTS/${part.speed},${frame},fps=${FPS},setsar=1${hold}[v0]`;
  const inputs = ['-ss', part.skip.toFixed(2), '-i', clip];
  bands.forEach(({ band, from, to }, i) => {
    inputs.push('-loop', '1', '-i', band);
    graph += `;[v${i}][${i + 1}:v]overlay=0:0:enable='between(t,${from.toFixed(2)},${to.toFixed(2)})'[v${i + 1}]`;
  });
  const audio = voice
    ? ['-i', voice, '-filter_complex', `${graph};[${bands.length + 1}:a]aresample=48000,adelay=${LEAD * 1000}:all=1,apad[a]`, '-map', `[v${bands.length}]`, '-map', '[a]']
    : [...SILENCE, '-filter_complex', graph, '-map', `[v${bands.length}]`, '-map', `${bands.length + 1}:a`];
  ff([...inputs, ...audio, '-t', len.toFixed(3), ...VIDEO, ...AUDIO, file]);
}

async function endSegment(file: string) {
  const card = path.join(dir('build', 'cards'), 'end.png');
  const cup = ['png', 'jpeg', 'jpg'].map(ext => shared('sheets', `teacup.${ext}`)).find(Boolean) ?? '';
  const [logo, tag, demo, who] = endLines;
  await render(page(`<div class="end"><div class="logo">${esc(logo ?? 'StayFlo')}</div><div class="tag">${esc(tag ?? '')}</div><div class="demo">${esc(demo ?? '')}</div><div class="who">${esc(who ?? '')}</div>${cup ? `<img src="data:image/${cup.endsWith('png') ? 'png' : 'jpeg'};base64,${readFileSync(cup).toString('base64')}">` : ''}</div>`), card);
  ff(['-loop', '1', '-framerate', String(FPS), '-i', card, ...SILENCE, '-map', '0:v', '-map', '1:a', '-t', '5', '-vf', `scale=${W}:${H},setsar=1`, ...VIDEO, ...AUDIO, file]);
}

function concat(pieces: string[], file: string) {
  const list = `${file}.txt`;
  writeFileSync(list, pieces.map(p => `file '${p}'`).join('\n'));
  ff(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', file]);
  rmSync(list);
}

async function build(placeholders: boolean) {
  rmSync(path.join(OUT, 'build'), { recursive: true, force: true });
  const segments: string[] = [];
  const next = () => path.join(dir('build'), `seg${String(segments.length).padStart(2, '0')}.mp4`);
  for (const shot of aiShots.filter(s => s.start < STAYFLO_START)) {
    const file = next();
    await aiSegment(shot, file, true);
    segments.push(file);
  }
  for (const [i, part] of screen.entries()) {
    const file = next();
    await screenSegment(part, i, file);
    segments.push(file);
  }
  for (const shot of aiShots.filter(s => s.start >= STAYFLO_START)) {
    const file = next();
    await aiSegment(shot, file, true);
    segments.push(file);
  }
  const end = next();
  await endSegment(end);
  segments.push(end);

  const joined = path.join(OUT, 'build', 'joined.mp4');
  concat(segments, joined);
  // Missing scenes stay grey cards, so a partial set of clips can be checked in place
  const missing = aiShots.filter(shot => !existsSync(path.join(OUT, 'shots', `${shot.id}.mp4`))).map(shot => shot.id);
  if (!placeholders && missing.length > 0) {
    console.warn(`  still grey: ${missing.join(', ')}`);
  }
  const out = path.join(OUT, placeholders ? `ep${N}-preview.mp4` : `ep${N}.mp4`);
  // Even out the clips' loudness to the level social apps play at
  ff(['-i', joined, '-c:v', 'copy', '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11', ...AUDIO, '-movflags', '+faststart', out]);
  console.log(`  ${out} (${duration(out).toFixed(1)} s)`);
}

// ---------------------------------------------------------------------------------------------------------

async function main() {
  const [stage, ...rest] = process.argv.slice(3);
  const go = rest.includes('--go');
  const only = rest.filter(a => a !== '--go');
  const paid = ['characters', 'keyframes', 'shots'].includes(stage ?? '');
  if (paid && !hasKey()) {
    throw new Error('FAL_KEY is not set: add FAL_KEY=… to .env.local');
  }
  if (paid && !go) {
    const seconds = aiShots.filter(s => only.length === 0 || only.includes(s.id)).reduce((sum, s) => sum + requested(s), 0);
    console.log(stage === 'shots' ? `This animates ${seconds} s of video (about $${(seconds * 0.235).toFixed(2)} at 1080p).` : 'This makes images at about $0.15 each.');
    console.log('Add --go to spend it.');
    return;
  }
  mkdirSync(OUT, { recursive: true });
  if (stage === 'characters') {
    await characters(only);
    if (!manifest.sheets.teacup) {
      manifest.sheets.teacup = await makeImage(`${STYLE}\n\nA single small white tea cup on a saucer, in the same blocky game style, steaming gently, on a plain warm linen-coloured (#E7E3DC) background. No text.`, [], '1:1', path.join(dir('sheets'), 'teacup.png'), 'tea cup');
      save();
    }
  } else if (stage === 'keyframes') {
    await keyframes(only);
  } else if (stage === 'shots') {
    await shots(only);
  } else if (stage === 'preview' || stage === 'build') {
    await build(stage === 'preview');
  } else {
    console.log('Stages: preview | characters | keyframes | shots | build (paid stages need --go)');
  }
  await browser?.close();
}

void main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  await browser?.close();
  process.exit(1);
});
