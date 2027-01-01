# Episode 3 — prompts for Gemini

**"रातको २ बजेको रिपोर्ट" (The 2 a.m. report)** · landscape 16:9 (the AI scenes are made vertical and shown in the middle with blurred sides) · about 2 minutes

The StayFlo half of the episode (36–72 s) and the end card are already made, in
`docs/sales/video/ep3/ep3-preview.mp4`. The grey cards in that file are the 10 cartoon scenes Gemini makes.

**How to use this file**

1. Open a **new chat** in the Gemini app. Paste **Step 1** (the brief). Attach `ep3-preview.mp4` to the same message, so Gemini sees the story and timing.
2. **Step 2:** make the character pictures, one message each. Download the ones you like.
3. **Step 3:** for each scene, attach the character pictures it lists, paste its prompt, and download the clip.
4. Save the files with the names given, in these folders:
   - pictures: `docs/sales/video/ep3/sheets/`
   - scene clips: `docs/sales/video/ep3/shots/` (`3.1.mp4`, `3.2.mp4` …)
5. Tell Claude. Claude puts the clips into the video in place of the grey cards, adds the Nepali captions, and makes `ep3.mp4`.

**Good to know**
- Gemini makes clips of about 8 seconds. Claude trims each one to its slot, so don't worry about length.
- Gemini can't edit `ep3-preview.mp4` itself. It only uses it as a guide.
- Captions are added by Claude, so the clips must have **no text**. If a clip comes out with letters or numbers in it, ask again.
- If Gemini's Nepali speech sounds wrong, ask for the clip **without dialogue** (just sound effects). The captions carry the lines anyway, and voices can be recorded later.
- Never write "Roblox" (or any game name) in a prompt. The style is described in words instead, so the characters are your own.

---

## Step 1 · The brief (paste once, at the start of the chat, with `ep3-preview.mp4` attached)

```
I'm making a short comedy series of vertical (9:16) videos to advertise StayFlo, a hotel
management app for hotels in Nepal. The series is called "Thapa Sir's Hotel". This is
Episode 3, "The 2 a.m. report". The attached video is my rough cut: the grey cards are the
cartoon scenes I need you to create; the dark app screens in the middle (36–72 s) and the
light end card are finished and stay as they are. Please watch it for the story and timing.

THE STORY: Bikash, the young receptionist of a small family hotel in Kathmandu, closes the
day by hand every night: counting rooms door to door, sorting cash and receipts, writing
the report on paper and sending a photo to the owner, Mr. Thapa. Last month he reported
42 rooms sold when it was really 38, so Mr. Thapa turned away a group of ten guests. Then
the hotel starts using StayFlo: the night audit does all of it, the report is right, and
Bikash goes home at half past midnight while Mr. Thapa drinks his tea, still hot.

THE LOOK (use it for every picture and clip I ask for): bright, stylised 3D animation in a
chunky low-poly game-avatar style. Characters are original blocky avatars: a rectangular
torso, chunky block arms and legs with simple hinged movement, a rounded head with a
simple cartoon face (dot or oval eyes, bold eyebrows, a simple smile or open mouth), and
clothes and accessories made of simple 3D shapes. Smooth, slightly glossy plastic-like
surfaces, flat clean colours, no detailed textures. The world is built from simple chunky
shapes too: a small family-run hotel in Kathmandu, Nepal, with warm wood, red brick,
carved Newari wooden window frames, marigold garlands, prayer flags and brass details.
Warm lighting, soft shadows, cheerful saturated colours: warm wood brown, brick red,
marigold orange, cream and deep green. Comedic, exaggerated acting with bouncy, snappy
animation (big jumps, arm flails, quick turns), like a funny game-video skit.

RULES FOR EVERYTHING YOU MAKE: vertical 9:16. Original characters: not copied from any
existing game or brand. No text, letters, numbers, subtitles, logos or watermarks anywhere
in the image (screens and papers may glow or show scribbles, never readable text). No game
interface (no chat box, health bar, leaderboard or buttons). Keep each character looking
exactly the same in every scene, using the reference pictures I attach.

I'll ask for the character pictures first, then each scene one by one. Please confirm you
understand, and don't create anything yet.
```

---

## Step 2 · The characters (one message each)

### 2a · Mr. Thapa (थापा सर), the owner → save as `sheets/thapa.png`

```
Create a character reference sheet in the look we agreed, 16:9, on a plain light grey
background: the same character shown full body from the front, from the side and from
the back, plus three head close-ups (calm, worried, delighted). Same design in every view.
No text or labels.

CHARACTER — MR. THAPA: an original blocky avatar, a man in his mid-50s, the hotel owner.
Rounded head, warm brown skin, a thick chunky grey-and-black moustache, rectangular
black-framed glasses, bushy grey eyebrows. He wears a traditional Nepali dhaka topi (a
tall soft cap with a multicolour geometric pattern), a navy-blue waistcoat over a white
shirt, and dark trousers. Slightly wider torso than the others. He almost always holds a
small white tea cup on a saucer. Personality: kind, proud of his hotel, easily stressed,
very dramatic eyebrows.
```

### 2b · Bikash (बिकाश), the receptionist → save as `sheets/bikash.png`

```
Create a character reference sheet in the look we agreed, 16:9, on a plain light grey
background: the same character shown full body from the front, from the side and from
the back, plus three head close-ups (calm, worried, delighted). Same design in every view.
No text or labels.

CHARACTER — BIKASH: an original blocky avatar, a young man about 24, the hotel
receptionist. Slim blocky body, rounded head, light brown skin, spiky black chunky hair,
big round worried eyes. He wears a maroon hotel uniform blazer with a small plain gold
name badge (no writing on it), a white shirt, a lanyard with a key card, and black
trousers. Usually holding a phone or a pen. Personality: hard-working, nervous,
fast-talking, loyal; he scratches the back of his head when he has bad news.
```

### 2c · The front desk at night → save as `sheets/set.png`

```
Create a set reference picture in the look we agreed, vertical 9:16: the hotel's small
front lobby at night, seen from the guest side. A wooden front desk with a brass bell, an
old thick register book, a calculator, a pile of paper bill slips and a cash drawer.
Behind the desk: a key board with brass hooks, a round wall clock, a framed picture of the
Himalaya, and a marigold garland over the door. One warm desk lamp. No people. No text.
```

### 2d · The tea cup for the end card → save as `sheets/teacup.png`

```
Create a square picture in the look we agreed: a single small white tea cup on a saucer,
steaming gently, on a plain warm linen-coloured background (hex #E7E3DC). Nothing else.
No text.
```

---

## Step 3 · The scenes

For each scene: **attach the pictures listed**, paste the prompt, and save the clip as the file named.
Each prompt is complete on its own, so it works even in a new chat.

**The voices** (Gemini uses these when the clip has speech):

| Character | Voice |
|---|---|
| Mr. Thapa | Man, mid-50s. Warm, deep, slightly gravelly. Kathmandu Nepali, slow and dignified, until he panics: then high and fast. Big sighs. |
| Bikash | Young man, early 20s. Quick, slightly high, nervous energy; mixes in English words ("sir", "system", "booking"). Drops to a guilty mumble when he admits a mistake. |
| Narrator | Friendly, upbeat, confident, a little playful. Clear, not too fast. |

The narrator's lines are not in the clips: the captions carry them. Ask for the narrator only if you plan to keep Gemini's audio.

### 3.1 · Hook (0–3 s) → `shots/3.1.mp4` · attach: `bikash.png`, `set.png`

```
A vertical 9:16 video clip in the look we agreed. Use the attached pictures: keep Bikash
and the front desk exactly as designed.

Night, 2 a.m. Bikash sits at the front desk under one warm lamp, surrounded by tall towers
of paper slips, a calculator and the thick register. His eyes are red, his spiky hair is
messy. The round wall clock behind him shows two o'clock. He stares at a slip, then at the
register, then back, mumbling to himself, eyes going from one to the other.

Camera: slow push-in from a medium shot to a close-up of his tired face.
Sound: a quiet night hum, a ticking clock, a crisp desk-bell "ding!" at the very start.
Dialogue (Bikash, tired mumble, in Nepali): "बयालीस कि अठतीस… बयालीस कि अठतीस…"
No text on screen.
```

### 3.2 · Counting rooms (3–9 s) → `shots/3.2.mp4` · attach: `bikash.png`

```
A vertical 9:16 video clip in the look we agreed. Keep Bikash exactly as in the attached
picture.

Bikash tiptoes down a dark hotel corridor holding a torch. Doors with brass room plates
(no readable numbers) line both sides. At each door he presses his ear to it, listens,
then counts on his fingers, comically tiptoeing on to the next one.

Camera: tracking shot from the side, following him down the corridor.
Sound: creaky floorboards, a distant dog barking, soft tiptoe steps. No dialogue.
No text on screen.
```

### 3.3 · Sorting the money (9–15 s) → `shots/3.3.mp4` · attach: `bikash.png`, `set.png`

```
A vertical 9:16 video clip in the look we agreed. Keep Bikash and the front desk exactly
as in the attached pictures.

Back at the desk, Bikash sorts banknotes, card slips and QR-payment receipts into neat
piles. A table fan turns towards him and a gust blows every pile into the air like
confetti. He flails, trying to grab the flying papers, then holds up one single banknote,
baffled.

Camera: medium shot, then a quick zoom on his baffled face.
Sound: fan whirr, a whoosh of paper, a cartoon "boing".
Dialogue (Bikash, exasperated, in Nepali): "नगद, कार्ड, QR, बैंक… अनि यो पचास रुपैयाँ कहाँबाट आयो?!"
No text on screen.
```

### 3.4 · The hand-written report (15–20 s) → `shots/3.4.mp4` · attach: `bikash.png`, `set.png`

```
A vertical 9:16 video clip in the look we agreed. Keep Bikash and the front desk exactly
as in the attached pictures.

Bikash writes a report by hand on a single sheet of paper (only scribbles, no readable
writing), yawning hugely. Then he holds his phone over the page and takes a photo; the
camera flash lights up his tired face for a moment.

Camera: close-up on the page and his hand, then up to his face at the flash.
Sound: pen scratching, a huge yawn, a phone camera shutter click. No dialogue.
No text on screen.
```

### 3.5 · Flashback: the phone call (20–26 s) → `shots/3.5.mp4` · attach: `thapa.png`

```
A vertical 9:16 video clip in the look we agreed, in warm sepia tones as a flashback to
last month. Keep Mr. Thapa exactly as in the attached picture.

Mr. Thapa stands in the lobby holding his phone to his ear, polite and apologetic, bowing
slightly several times as he talks, then hangs up and sighs.

Camera: medium shot, gentle and still.
Sound: soft nostalgic hum, the click of the call ending.
Dialogue (Mr. Thapa, polite and apologetic, in Nepali): "माफ गर्नुहोस्, यो हप्ता होटल फुल छ।"
No text on screen.
```

### 3.6 · The mistake (26–30 s) → `shots/3.6.mp4` · attach: `thapa.png`, `bikash.png`, `set.png`

```
A vertical 9:16 video clip in the look we agreed, still in warm sepia tones. Keep Mr.
Thapa, Bikash and the front desk exactly as in the attached pictures.

Mr. Thapa looks down at the open register at the front desk. His tea cup slips from his
hand and freezes in mid-air. Next to him, Bikash slowly scratches the back of his head,
looking guilty.

Camera: medium two-shot, then a quick cut to the frozen tea cup.
Sound: a record-scratch freeze.
Dialogue (Bikash, guilty mumble, in Nepali): "सर… एउटा सानो समस्या भयो। बयालीस होइन… अठतीस रहेछ।"
No text on screen.
```

### 3.7 · "Small?!" (30–33 s) → `shots/3.7.mp4` · attach: `thapa.png`

```
A vertical 9:16 video clip in the look we agreed, back in full colour. Keep Mr. Thapa
exactly as in the attached picture.

Close-up of Mr. Thapa. His eyes go wide and his bushy eyebrows pop right off his head
with a cartoon spring, then bounce back. He throws his hands up in outrage.

Camera: fast push-in to an extreme close-up.
Sound: a cartoon "pop!", then a dramatic sting.
Dialogue (Mr. Thapa, outraged, high and fast, in Nepali): "सानो?! दस जनाको ग्रुप फर्काएँ मैले!"
No text on screen.
```

### 3.8 · The switch (33–36 s) → `shots/3.8.mp4` · attach: `set.png`

```
A vertical 9:16 video clip in the look we agreed. Keep the front desk exactly as in the
attached picture.

The messy front desk at night, buried in paper piles. The whole scene breaks apart into
chunky blocks that spin through the air and click back together into the same desk, now
calm and perfectly tidy: no papers, a laptop open on the desk (screen glowing, no readable
text), the brass bell, a small plant, warm lamp light. No people.

Camera: static, centred.
Sound: whoosh, then satisfying block clicks, then a bright game-style "power-up" chime.
No dialogue. No text on screen.
```

**36–72 s: StayFlo.** Already finished in the preview. Nothing to make here.

### 3.8b · Done before midnight (after StayFlo, before 3.9) → `shots/3.8b.mp4` · attach: `bikash.png`, `set.png`

```
A vertical 9:16 video clip in the look we agreed. Use the attached pictures: keep Bikash and
the front desk exactly as designed.

Night, about 12:20. The same front desk, now calm and perfectly tidy: no paper piles, a
laptop open on the desk (the screen glows softly, no readable text), the brass bell, a
small plant, the warm desk lamp. The round wall clock behind shows twenty past twelve.
Bikash leans back in his chair, relaxed and smiling, then turns to the camera and talks to
the viewer like a friend. On the first half of his line he points with his thumb over his
shoulder at an old thick register book sitting closed on a shelf, and makes a tired face
remembering it; on the second half he taps the laptop proudly and grins. At the end he
closes the laptop, stands up and picks up a chunky scooter helmet from under the desk.

Camera: medium shot, slow gentle push-in to his face, holding while he talks.
Sound: quiet night hum, the clock ticking softly, a soft laptop-lid click at the end.
Dialogue (Bikash, relaxed and proud, quick and natural, in Nepali, about 8 seconds):
"पहिले रातभर कोठा गन्थें, पैसा मिलाउँथें — अनि पनि रिपोर्ट गलत! अब StayFlo ले सबै आफैं मिलाउँछ, रिपोर्ट ठ्याक्कै।"
No text on screen.
```

If the line comes out rushed or cut off, ask for the shorter version: *"पहिले रातभर गन्थें, अनि पनि गलत! अब StayFlo ले ठ्याक्कै मिलाउँछ।"*, and tell Claude which one you used, so the subtitle matches.

### 3.9 · Going home (72–77 s) → `shots/3.9.mp4` · attach: `bikash.png`

```
A vertical 9:16 video clip in the look we agreed. Keep Bikash exactly as in the attached
picture.

12:30 at night, outside the hotel: a small brick-and-wood building with carved Newari
windows, a marigold garland over the door and prayer flags. Bikash, fresh and smiling,
puts on a chunky helmet, hops onto a small blocky scooter and rides off down the quiet
Kathmandu street, waving back at the hotel.

Camera: wide shot of the hotel front, the scooter riding out of frame.
Sound: scooter engine starting, a happy little horn beep.
Dialogue (Bikash, cheerful, calling out, in Nepali): "सर, म घर गएँ है! साढे बाह्र बजे!"
No text on screen.
```

### 3.10 · Tea, still hot (77–84 s) → `shots/3.10.mp4` · attach: `thapa.png`

```
A vertical 9:16 video clip in the look we agreed. Keep Mr. Thapa exactly as in the
attached picture.

Sunrise over Kathmandu rooftops, with distant white Himalayan mountains. Mr. Thapa stands
on the hotel roof in a cosy shawl, looking at his phone (the screen glows, no readable
text). He smiles, relaxed, and sips his steaming tea.

Camera: slow pull-back from his face to the wide sunrise view.
Sound: morning birds, a distant temple bell, a satisfied sip.
Dialogue (Mr. Thapa, warm and content, in Nepali): "चालीसमा चौँतीस कोठा। हरेक पैसाको हिसाब। …चिया तातै छ।"
No text on screen.
```

---

## Step 4 · Back to Claude

When the clips are saved in `docs/sales/video/ep3/shots/` (and the tea cup in `sheets/teacup.png`), tell Claude.
Claude builds `docs/sales/video/ep3/ep3.mp4` with the clips in place, the Nepali captions, the StayFlo screens and the end card.
Any scene you're missing stays a grey card until you add it. Rebuild any time with `npx tsx scripts/demo/video/episode.ts 3 build` (add `--mute` to drop the clips' own sound).

---

## Step 5 · Bikash's voice-over for the StayFlo part

In the middle of the episode (the app screens, **0:53.7 to 1:43.0**), Bikash talks the viewer through what he's doing.
The subtitles already show his lines. The Gemini app can't give you an audio file, so you get his voice from **videos**: Gemini makes a short clip of Bikash saying each part, and only its sound is used. The picture doesn't matter.

The StayFlo part is longer than one 8-second clip, so it's split into **9 clips**, each matching one block of subtitles.

### Two ways to sync

- **A · Let Claude do it (recommended).** Save each Gemini video, as it is, as the file named below in `docs/sales/video/ep3/voice/` (create the `voice` folder), e.g. `voice/screen2a.mp4`. Tell Claude.
  The build takes the sound out of each video, trims the silence at both ends, and joins the a/b halves. It places each part at the start of its scene and times the subtitles to the speech. If he talks a little longer than a scene, the screen waits for him. Nothing to line up by hand.
- **B · Sync it yourself** in your editor, using the timings below. They're timestamps in the current `ep3.mp4`.
  A few windows are very short (1–2 seconds), so a natural read will run over them. In your editor, let it overlap the next line slightly, or freeze the frame. Way A handles this automatically.

### Gemini chat setup (once)

Open a **new chat** in the Gemini app, attach `sheets/bikash.png`, and paste:

```
I need short vertical (9:16) video clips of one character speaking to camera, in Nepali. I
only use the SOUND of these clips (I will extract his voice for a voice-over), so the voice
matters far more than the picture.

THE CHARACTER — BIKASH (see the attached picture, keep him looking like it): an original
blocky 3D game-avatar style young man, about 24, the receptionist of a small family hotel in
Kathmandu. Spiky black hair, maroon hotel blazer with a plain gold badge, lanyard. He sits at
a tidy wooden front desk at night with a laptop and a warm lamp, and talks to the camera like
he's showing a friend something on his screen.

HIS VOICE (identical in every clip): a young Nepali man in his early 20s. Quick, slightly
high, friendly, a little playful; natural casual Kathmandu Nepali, the way young people
really talk, with English software words said in English ("Night audit", "Take payment",
"Check out", "Acknowledge", "Reports"). A real person, not a radio announcer.

RULES FOR EVERY CLIP, all of them important:
- He says EXACTLY the words I give, in that order. No extra words, greetings or sounds.
- He starts speaking within the first half second of the clip.
- He finishes within the time I give, then stays quiet until the clip ends.
- Sound: ONLY his voice, close and clear. No music, no sound effects, no background noise,
  no room echo.
- No text or subtitles on screen.

I'll send one line at a time. Please confirm, and don't make anything yet.
```

Then send each clip below as its own message. Keep the voice the same in every clip: if one comes out with a different voice, ask for it again in the same chat.

**If something goes wrong**
- **Music or sound effects** in the clip: ask again with *"Same clip again, but absolutely no music or sound effects — only his voice."*
- **A word mispronounced:** rewrite it the way it should sound and ask again. The subtitles stay as they are.
- **Hindi or English instead of Nepali:** add *"Speak in Nepali (नेपाली), Kathmandu accent."* at the start of the message.
- **Too slow:** add *"Say it noticeably faster, like an excited young man."*

### The 9 clips

**Clip 1 · the night audit page** → save as `voice/screen1.mp4` · in the episode **0:53.7 – 1:01.1** (7.4 s)

| Starts at | Window | Line |
|---|---|---|
| 0:53.7 | 2.2 s | अब म StayFlo मा Night audit खोल्छु। |
| 0:55.9 | 2.4 s | आज मिलाउन बाँकी तीनवटा कुरा यसले आफैं देखाइदिन्छ। |
| 0:58.3 | 2.8 s | नआएका पाहुना, रोहनजीको चेक-आउट, अनि क्याफेको बिल। |

```
Clip 1. Bikash speaks to camera at the desk, calm and pleased, showing a friend.
He says exactly this, starting immediately, and finishes within 7.4 seconds:

अब म StayFlo मा Night audit खोल्छु।
आज मिलाउन बाँकी तीनवटा कुरा यसले आफैं देखाइदिन्छ।
नआएका पाहुना, रोहनजीको चेक-आउट, अनि क्याफेको बिल।

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 2 · taking Rohan's payment** → save as `voice/screen2a.mp4` · in the episode **1:01.1 – 1:08.4** (7.3 s)

| Starts at | Window | Line |
|---|---|---|
| 1:01.1 | 1.3 s | पहिले रोहनजीको बुकिङ। |
| 1:02.4 | 2.8 s | फोलियोमा पूरै बिल छ — रुपैयाँ दस हजार नौ सय तीस। |
| 1:05.2 | 3.2 s | Take payment, Cash, Record payment। |

```
Clip 2. Bikash speaks to camera at the desk, brisk and confident, like ticking off steps.
He says exactly this, starting immediately, and finishes within 7.3 seconds:

पहिले रोहनजीको बुकिङ।
फोलियोमा पूरै बिल छ — रुपैयाँ दस हजार नौ सय तीस।
Take payment, Cash, Record payment।

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 3 · the check-out** → save as `voice/screen2b.mp4` · in the episode **1:08.4 – 1:11.4** (3.0 s)

| Starts at | Window | Line |
|---|---|---|
| 1:08.4 | 1.7 s | बाँकी शून्य। |
| 1:10.1 | 1.3 s | अनि Check out — तीन सय आठ खाली! |

```
Clip 3. Bikash speaks to camera at the desk, quick, satisfied, a small triumph on the last word.
He says exactly this, starting immediately, and finishes within 3.0 seconds:

बाँकी शून्य।
अनि Check out — तीन सय आठ खाली!

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 4 · the two acknowledgements** → save as `voice/screen3.mp4` · in the episode **1:11.4 – 1:17.3** (5.8 s)

| Starts at | Window | Line |
|---|---|---|
| 1:11.4 | 3.2 s | राजेशजी आउनुभएन — Acknowledge। |
| 1:14.6 | 1.7 s | क्याफेको बिल भोलि — Acknowledge। |
| 1:16.3 | 1.0 s | सबै मिल्यो! |

```
Clip 4. Bikash speaks to camera at the desk, quick and happy, relief on the last line.
He says exactly this, starting immediately, and finishes within 5.8 seconds:

राजेशजी आउनुभएन — Acknowledge।
क्याफेको बिल भोलि — Acknowledge।
सबै मिल्यो!

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 5 · the audit starting** → save as `voice/screen4a.mp4` · in the episode **1:17.3 – 1:24.3** (7.0 s)

| Starts at | Window | Line |
|---|---|---|
| 1:17.3 | 2.6 s | अब Start night audit। |
| 1:19.9 | 4.4 s | बाँकी सबै StayFlo आफैं गर्छ — no-show, कोठाको शुल्क, खाता, तथ्याङ्क… |

```
Clip 5. Bikash speaks to camera at the desk, building excitement, listing the steps faster and faster.
He says exactly this, starting immediately, and finishes within 7.0 seconds:

अब Start night audit।
बाँकी सबै StayFlo आफैं गर्छ — no-show, कोठाको शुल्क, खाता, तथ्याङ्क…

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 6 · the audit finishing** → save as `voice/screen4b.mp4` · in the episode **1:24.3 – 1:26.5** (2.2 s)

| Starts at | Window | Line |
|---|---|---|
| 1:24.3 | 2.2 s | …अनि दिन बन्द। मैले एउटा कोठा पनि गन्नु परेन! |

```
Clip 6. Bikash speaks to camera at the desk, delighted, almost laughing.
He says exactly this, starting immediately, and finishes within 2.2 seconds:

…अनि दिन बन्द। मैले एउटा कोठा पनि गन्नु परेन!

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 7 · Mr. Thapa's occupancy report** → save as `voice/screen5a.mp4` · in the episode **1:26.5 – 1:32.3** (5.9 s)

| Starts at | Window | Line |
|---|---|---|
| 1:26.5 | 5.9 s | बिहान थापा सरले Reports खोल्नुहुन्छ — हिजो चालीसमा चौँतीस कोठा, पचासी प्रतिशत। |

```
Clip 7. Bikash speaks to camera at the desk, proud.
He says exactly this, starting immediately, and finishes within 5.9 seconds:

बिहान थापा सरले Reports खोल्नुहुन्छ — हिजो चालीसमा चौँतीस कोठा, पचासी प्रतिशत।

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 8 · the payments report** → save as `voice/screen5b.mp4` · in the episode **1:32.3 – 1:38.0** (5.7 s)

| Starts at | Window | Line |
|---|---|---|
| 1:32.3 | 5.7 s | भुक्तानी पनि मिलेको — नगद, कार्ड, बैंक, जम्मा रुपैयाँ चौवन्न हजार आठ सय बत्तीस। |

```
Clip 8. Bikash speaks to camera at the desk, proud, clear on the total.
He says exactly this, starting immediately, and finishes within 5.7 seconds:

भुक्तानी पनि मिलेको — नगद, कार्ड, बैंक, जम्मा रुपैयाँ चौवन्न हजार आठ सय बत्तीस।

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 9 · the report on Mr. Thapa's phone** → save as `voice/screen6.mp4` · in the episode **1:38.0 – 1:43.0** (5.0 s)

| Starts at | Window | Line |
|---|---|---|
| 1:38.0 | 5.0 s | सरले फोनमै हेर्नुहुन्छ — होटल नआईकन! |

```
Clip 9. Bikash speaks to camera at the desk, warm, a little cheeky.
He says exactly this, starting immediately, and finishes within 5.0 seconds:

सरले फोनमै हेर्नुहुन्छ — होटल नआईकन!

Only his voice: no music, no sound effects. No text on screen.
```

---

## Step 6 · Refining the finished episode

Gemini can't edit `ep3.mp4` itself. It can watch it, tell you exactly what to fix, and remake single scenes or voice lines.
So refining is a loop: **review → remake what's weak → Claude rebuilds**.
Run the review after Bikash's voice is in, so it judges the real thing.

### 6a · Review (new chat in the Gemini app, attach `ep3.mp4`)

```
You are a video editor and comedy director who makes short ads for small businesses in
Nepal. Attached is Episode 3 of "Thapa Sir's Hotel" (थापा सरको होटल), a 2-minute landscape
(16:9) comedy ad for StayFlo, a hotel management app for small hotels in Nepal. It will be
posted on YouTube and Facebook for hotel owners in Nepal.

How it's built, so you don't flag these as mistakes:
- The story, subtitles and voices are in Nepali. The app on screen is in English on purpose
  (hotels use it in English) and must stay that way.
- The cartoon scenes were made with AI in an original chunky blocky game-avatar style. They
  are vertical clips, shown in the middle of the frame with a blurred copy filling the sides.
- In the middle, the app is shown full screen while Bikash, the young receptionist, explains
  in his own voice what he's doing; the subtitle band under the screen shows his words.
- The story: Bikash used to close the day by hand at 2 a.m. and once reported 42 rooms
  instead of 38, so Mr. Thapa turned away a group of ten. With StayFlo's night audit the
  report is right and Bikash goes home at 12:30.

Watch the whole video, listening as well as watching, and give me:

1. The first 5 seconds: would a hotel owner scrolling Facebook stop? If not, the single
   change that would make them.
2. A table of problems, one row each, columns: timestamp (m:ss), scene, problem, fix.
   Check for: a character whose look changes between scenes (face, cap, glasses, moustache,
   blazer colour, badge); any text, numbers, logos or watermarks inside the cartoon scenes;
   AI glitches (extra fingers, melting objects, flicker); lips that don't match the speech;
   Nepali that sounds unnatural or mispronounced (say which word); Bikash's voice-over not
   matching the screen at that moment, or the subtitle disagreeing with what he says; voice
   or sound levels that jump between scenes; cuts that drag or feel abrupt; app screens on
   too long or too short to follow.
3. Pacing: which seconds to cut to tighten it, and the ideal total length for Facebook and
   YouTube.
4. Is the app's value clear to a hotel owner who has never heard of StayFlo? If not, which
   one line of Bikash's voice-over would you change, and to what (in Nepali)?
5. For every cartoon scene you'd remake: a complete new video prompt I can paste into a
   new chat, in the same style, ending with "No text on screen."
6. For every voice line you'd redo: the new Nepali line and how to say it.
7. Three YouTube titles and a Facebook post caption in Nepali (with the English meaning),
   plus 8 hashtags.

Be specific and blunt. Don't praise what works unless it's needed to explain a fix.
```

### 6b · Remake one cartoon scene (new chat, attach the pictures the scene lists in Step 3)

Paste the brief from **Step 1** first, then:

```
Remake scene [3.N]. Here is the original prompt:

[paste the scene's prompt from Step 3]

What was wrong with the last version: [paste the problem from the review, e.g. "Bikash's
blazer turned red and his badge disappeared", or "the clock showed numbers"].

Keep everything else the same. Match the attached reference pictures exactly: same face,
same clothes, same colours, same proportions. Vertical 9:16. No text, letters, numbers,
logos or watermarks anywhere. No text on screen.
```

Save it over the old file (`shots/3.N.mp4`) and tell Claude which scenes changed, so it re-times their cuts.

### 6c · Redo one voice line

In the same Gemini chat as Step 5, send that clip's message again, with one line on how to say it differently, for example:

```
Same clip again, but say it faster and more excited, with a proud little laugh at the end.
```

Save it over the old file (e.g. `voice/screen4b.mp4`). If you change the words, tell Claude the new text so the subtitles match.
