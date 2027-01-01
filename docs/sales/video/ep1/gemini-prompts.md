# Episode 1 — prompts for Gemini

**"२०४ त बुक भइसक्यो!" (204's already taken!)** · landscape 16:9 (the AI scenes are made vertical and shown in the middle with blurred sides) · about 2 minutes

The StayFlo part of the episode and the end card are already made, in `docs/sales/video/ep1/ep1-preview.mp4`.
The grey cards in that file are the 11 cartoon scenes Gemini makes.

**How to use this file**

1. Open a **new chat** in the Gemini app. Paste **Step 1** (the brief) and attach `ep1-preview.mp4`, so Gemini sees the story and timing.
2. **Step 2:** make the three new character pictures (Maya Didi, the couple, the chef). Mr. Thapa, Bikash, the front desk and the tea cup are **reused from Episode 3**: they're in `docs/sales/video/ep3/sheets/`. Attach those same files whenever a scene asks for them, so the characters look the same in every episode.
3. **Step 3:** for each scene, attach the pictures it lists, paste its prompt, and download the clip.
4. Save the files with the names given:
   - new pictures: `docs/sales/video/ep1/sheets/` (`maya.jpeg`, `couple.jpeg`, `chef.jpeg`)
   - scene clips: `docs/sales/video/ep1/shots/` (`1.1.mp4`, `1.2.mp4` … `1.8b.mp4` … `1.10.mp4`)
5. Tell Claude. Claude puts the clips in place of the grey cards, adds the Nepali captions, and makes `ep1.mp4`.
6. **Step 5:** Bikash's voice for the StayFlo part. **Step 6:** refining.

**Good to know**
- Gemini makes clips of about 8–10 seconds. Claude trims each one to keep its whole line, so don't worry about length.
- Captions are added by Claude, so the clips must have **no text**. If a clip comes out with letters or numbers in it (room numbers on doors, a bill with digits), ask again.
- If Gemini's Nepali speech sounds wrong, ask for the clip **without dialogue**. The captions carry the lines anyway.
- Never write "Roblox", "LEGO", "Minecraft" or any game name in a prompt. The style is described in words, so the characters are your own.

---

## Step 1 · The brief (paste once, at the start of the chat, with `ep1-preview.mp4` attached)

```
I'm making a short comedy series of videos to advertise StayFlo, a hotel management app for
hotels in Nepal. The series is called "Thapa Sir's Hotel". This is Episode 1, "204's already
taken!". The attached video is my rough cut: the grey cards are the cartoon scenes I need you
to create (as vertical 9:16 clips); the dark app screens in the middle and the light end card
are finished and stay as they are. Please watch it for the story and timing.

THE STORY: one busy Friday evening at a small family hotel in Kathmandu, five things go
wrong, all because the hotel's information lives in five places and is copied by hand: a
young couple arrives with an online booking for room 204, but it was never copied into the
register and 204 was given away; the chef finds a guest's dinner slip that never reached
the bill; Bikash, the receptionist, writes a guest's PAN number wrong on a hand-written bill
and has to cancel it; the cash drawer is 3,200 rupees short; and next morning Maya Didi,
the head of housekeeping, opens room 108 to find a guest already inside a room nobody
cleaned. Mr. Thapa, the owner, sits under the pile of paper while his tea goes cold. Then
the hotel switches to StayFlo, everything is in one place, the couple checks in in two
minutes, and Mr. Thapa's tea is hot again.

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
in the image (doors, screens, papers and bills may show shapes or scribbles, never readable
text or digits). No game interface (no chat box, health bar, leaderboard or buttons). Keep
each character looking exactly the same in every scene, using the reference pictures I
attach.

I'll ask for the new character pictures first, then each scene one by one. Please confirm
you understand, and don't create anything yet.
```

---

## Step 2 · The new characters (one message each)

### 2a · Maya Didi (माया दिदी), head of housekeeping → save as `sheets/maya.jpeg`

```
Create a character reference sheet in the look we agreed, 16:9, on a plain light grey
background: the same character shown full body from the front, from the side and from
the back, plus three head close-ups (calm, shocked, delighted). Same design in every view.
No text or labels.

CHARACTER — MAYA DIDI: an original blocky avatar, a woman in her 40s, head of
housekeeping. Rounded head, brown skin, black chunky hair in a neat bun, a small red tika
on her forehead. She wears a teal housekeeping tunic with a white apron, a walkie-talkie
clipped to her belt, and holds a clipboard. Personality: firm, efficient, warm; her voice
carries down every corridor.
```

### 2b · The couple → save as `sheets/couple.jpeg`

```
Create a character reference sheet in the look we agreed, 16:9, on a plain light grey
background: two characters standing side by side, shown full body from the front and from
the side, plus their two head close-ups (happy, upset). Same design in every view. No text
or labels.

CHARACTERS — THE COUPLE: two young traveller avatars in their late 20s, tourists arriving
from a trek. The woman: light skin, a chunky brown ponytail, an orange hiking jacket. The
man: tan skin, short chunky black hair, a short beard, a green hiking jacket and a knitted
cap. Both carry big trekking backpacks with a rolled sleeping mat. The woman holds up a
phone whose screen glows (no readable text).
```

### 2c · The chef → save as `sheets/chef.jpeg`

```
Create a character reference sheet in the look we agreed, 16:9, on a plain light grey
background: the same character shown full body from the front and from the side, plus
three head close-ups (calm, horrified, laughing). No text or labels.

CHARACTER — THE CHEF: an original blocky avatar, a big jolly man in his 40s, the hotel's
cook. Rounded head, brown skin, a huge chunky black moustache, a tall white chef's hat, a
white chef's jacket with an orange neckerchief, and a stained apron. Usually holding a
ladle.
```

---

## Step 3 · The scenes

For each scene: **attach the pictures listed**, paste the prompt, and save the clip as the file named.
Pictures marked *(ep3)* are in `docs/sales/video/ep3/sheets/`, and the others are in `docs/sales/video/ep1/sheets/`.
Each prompt is complete on its own, so it works even in a new chat.

**The voices** (Gemini uses these when the clip has speech):

| Character                     | Voice                                                                                                                                                            |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mr. Thapa                     | Man, mid-50s. Warm, deep, slightly gravelly. Kathmandu Nepali, slow and dignified, until he panics: then high and fast. Big sighs.                               |
| Bikash                        | Young man, early 20s. Quick, slightly high, nervous energy; mixes in English words ("sir", "booking", "PAN"). Drops to a guilty mumble when he admits a mistake. |
| Maya Didi                     | Woman, 40s. Firm, loud, clear; a voice that carries down a corridor.                                                                                             |
| The couple (the woman speaks) | Young woman, late 20s, a foreign traveller speaking simple Nepali with a slight accent, upset but polite.                                                        |
| The chef                      | Big jolly man, 40s, booming voice, dramatic.                                                                                                                     |
| Narrator                      | Friendly, upbeat, confident, a little playful. Clear, not too fast.                                                                                              |
|                               |                                                                                                                                                                  |

The narrator's lines are not in the clips: the captions carry them.

### 1.1 · Hook → `shots/1.1.mp4` · attach: `couple.jpeg`, `bikash.jpeg` *(ep3)*, `set.jpeg` *(ep3)*

```
A vertical 9:16 video clip in the look we agreed. Use the attached pictures: keep the
couple, Bikash and the front desk exactly as designed.

Friday evening, the hotel's small front desk. Close-up of the young traveller couple at the
desk, with their big backpacks, the woman holding up her glowing phone towards the camera
(the screen glows, no readable text). Behind the desk, Bikash looks from the phone to the
old thick register book, then back to the phone, and starts sweating big cartoon drops.

Camera: close-up on the phone and the couple, then rack focus to Bikash's sweating face.
Sound: a crisp desk-bell "ding!" at the very start, the busy murmur of a lobby.
Dialogue (the woman, upset but polite, in Nepali with a slight foreign accent):
"हामीले तीन हप्ता अगाडि नै बुक गरेका थियौँ!"
No text on screen.
```

### 1.2 · "A small problem" → `shots/1.2.mp4` · attach: `bikash.jpeg` *(ep3)*, `thapa.jpeg` *(ep3)*, `set.jpeg` *(ep3)*

```
A vertical 9:16 video clip in the look we agreed. Keep Bikash, Mr. Thapa and the front desk
exactly as in the attached pictures.

Bikash flips the pages of the thick register frantically; on one page a single box is
circled in red pen (scribbles only, no readable writing). He freezes, scratches the back of
his head, and turns slowly to Mr. Thapa, who has just walked in holding his small white tea
cup on its saucer. Mr. Thapa's bushy eyebrows shoot up.

Camera: medium shot of Bikash at the register, whip pan to Mr. Thapa's face.
Sound: frantic page flips, then a comic "dun-dun".
Dialogue: Bikash (guilty mumble, in Nepali): "सर… एउटा सानो समस्या भयो।"
Then Mr. Thapa (high and outraged, in Nepali): "सानो?!"
No text on screen.
```

### 1.3 · The dinner slip → `shots/1.3.mp4` · attach: `chef.jpeg`

```
A vertical 9:16 video clip in the look we agreed. Keep the chef exactly as in the attached
picture.

The hotel's small steaming kitchen: brass pots bubbling, a row of spice jars on a wooden
shelf, steam everywhere. The chef reaches behind a spice jar and pulls out a crumpled
paper slip (scribbles only, no readable writing). He holds it up to the camera in horror,
his huge moustache drooping.

Camera: medium shot, then a quick push-in to his horrified face and the slip.
Sound: bubbling pots, a sizzle, a comic horror sting.
Dialogue (the chef, booming and dramatic, in Nepali): "तीन सय एघारको डिनर बिल… यहाँ पो रहेछ!"
No text on screen.
```

### 1.4 · The wrong PAN → `shots/1.4.mp4` · attach: `bikash.jpeg` *(ep3)*, `set.jpeg` *(ep3)*

```
A vertical 9:16 video clip in the look we agreed. Keep Bikash and the front desk exactly as
in the attached pictures.

Bikash hand-writes a bill in a carbon-copy bill book (scribbles only, no readable digits).
He stops, squints, scribbles out a line, groans, and tears the whole page out. A cartoon
question mark pops up and floats above a stack of torn bills next to him.

Camera: close-up on the bill book and his pen, then up to his face.
Sound: pen scratching, a loud paper rip, a comic "boing" for the question mark.
Dialogue (Bikash, mumbling to himself, in Nepali): "PAN नम्बर गलत लेखेछु…"
No text on screen.
```

### 1.5 · The cash drawer → `shots/1.5.mp4` · attach: `bikash.jpeg` *(ep3)*, `set.jpeg` *(ep3)*

```
A vertical 9:16 video clip in the look we agreed. Keep Bikash and the front desk exactly as
in the attached pictures.

Late night at the front desk, one warm lamp. Bikash counts banknotes from the open cash
drawer, licking his thumb, then counts them all again. He stares at the calculator, which
shows only a minus sign (no digits), and his jaw drops. The round wall clock behind him
shows eleven o'clock.

Camera: medium shot, then a quick zoom on the calculator and back to his shocked face.
Sound: banknotes flicking, calculator beeps, a sad trombone "wah-wah".
Dialogue (Bikash, baffled, in Nepali): "तीन हजार दुई सय कम… कहाँ गयो?"
No text on screen.
```

### 1.6 · Room 108 → `shots/1.6.mp4` · attach: `maya.jpeg`

```
A vertical 9:16 video clip in the look we agreed. Keep Maya Didi exactly as in the attached
picture.

Morning, a hotel corridor with warm wooden doors (no readable numbers). Maya Didi opens a
room door with her clipboard, ready to work. Inside, a guest in striped pyjamas (an
original blocky avatar, a sleepy middle-aged man) is already sitting on an unmade bed piled
with used towels, holding a toothbrush. They both see each other and scream, arms flying
up; Maya drops her clipboard.

Camera: from behind Maya as the door swings open, then a quick two-shot of both screaming.
Sound: a door creak, a double cartoon scream, the clipboard clattering.
Dialogue (Maya, loud and shocked, in Nepali): "यो कोठा त सफा नै भएको थिएन!"
No text on screen.
```

### 1.7 · Cold tea → `shots/1.7.mp4` · attach: `thapa.jpeg` *(ep3)*, `set.jpeg` *(ep3)*

```
A vertical 9:16 video clip in the look we agreed. Keep Mr. Thapa and the front desk exactly
as in the attached pictures.

Mr. Thapa sits alone at the front desk, almost buried under a comic pile: the thick
register, the carbon bill book, crumpled kitchen slips, the cash drawer and a closed
laptop. He looks down at his small white tea cup; the last wisp of steam rises from it and
stops. He sighs a huge sigh, shoulders sinking.

Camera: slow push-in from a wide shot to his sad face and the cup.
Sound: a quiet clock tick, a long sigh.
Dialogue (Mr. Thapa, tired, slow, in Nepali): "चिया पनि सेलायो।"
No text on screen.
```

### 1.8 · The switch → `shots/1.8.mp4` · attach: `set.jpeg` *(ep3)*

```
A vertical 9:16 video clip in the look we agreed. Keep the front desk exactly as in the
attached picture.

The messy front desk, buried in paper piles, bill books and kitchen slips. The whole scene
breaks apart into chunky blocks that spin through the air and click back together into the
same desk, now calm and perfectly tidy: no papers, a laptop open on the desk (screen
glowing, no readable text), the brass bell, a small plant, warm light. No people.

Camera: static, centred.
Sound: whoosh, then satisfying block clicks, then a bright game-style "power-up" chime.
No dialogue. No text on screen.
```

**The StayFlo part** comes here. It's already finished, so there's nothing to make.

### 1.8b · Everything in one place (after StayFlo, before 1.9) → `shots/1.8b.mp4` · attach: `bikash.jpeg` *(ep3)*, `set.jpeg` *(ep3)*

```
A vertical 9:16 video clip in the look we agreed. Use the attached pictures: keep Bikash and
the front desk exactly as designed.

Evening, the calm tidy front desk with a laptop open on it (the screen glows softly, no
readable text). Bikash, relaxed and smiling, turns to the camera and talks to the viewer
like a friend. On the first half of his line he counts five things off on his fingers,
pointing back at a shelf behind him where the old thick register, a carbon bill book, a
kitchen slip, a cash box and a clipboard are piled up; on the second half he sweeps a hand
proudly over the laptop and grins.

Camera: medium shot, slow gentle push-in, holding while he talks.
Sound: a quiet, happy lobby murmur.
Dialogue (Bikash, relaxed and proud, quick and natural, in Nepali, about 8 seconds):
"पहिले सबै कुरा पाँच ठाउँमा — हातले सार्नुपर्थ्यो! अब सबै StayFlo मा, एकै ठाउँ।"
No text on screen.
```

### 1.9 · Two-minute check-in → `shots/1.9.mp4` · attach: `couple.jpeg`, `bikash.jpeg` *(ep3)*, `set.jpeg` *(ep3)*

```
A vertical 9:16 video clip in the look we agreed. Keep the couple, Bikash and the front desk
exactly as in the attached pictures.

The calm, tidy lobby. Smiling, Bikash hands the couple a brass room key across the desk.
They beam, wave goodbye and walk off happily towards the stairs with their big backpacks.
As soon as they turn away, Bikash does a tiny victory fist-pump below the desk.

Camera: medium shot over the desk, holding on Bikash for the fist-pump.
Sound: a key jingle, happy footsteps, a little "ta-da" sting on the fist-pump.
Dialogue (Bikash, quietly delighted, to himself, in Nepali): "दुई मिनेटमा चेक-इन!"
No text on screen.
```

### 1.10 · Hot tea → `shots/1.10.mp4` · attach: `thapa.jpeg` *(ep3)*

```
A vertical 9:16 video clip in the look we agreed. Keep Mr. Thapa exactly as in the attached
picture.

Mr. Thapa, relaxed in the calm lobby, lifts his small white tea cup; it steams generously.
He takes a slow sip, closes his eyes, and smiles a big contented smile under his moustache.

Camera: close-up, gentle and still.
Sound: a satisfied sip, soft birdsong.
Dialogue (Mr. Thapa, warm and content, slow, in Nepali): "चिया तातै छ।"
No text on screen.
```

---

## Step 4 · Back to Claude

When the clips are saved in `docs/sales/video/ep1/shots/`, tell Claude.
Claude builds `docs/sales/video/ep1/ep1.mp4` with the clips in place, the Nepali captions, the StayFlo screens and the end card.
Any scene you're missing stays a grey card until you add it.

---

## Step 5 · Bikash's voice-over for the StayFlo part

In the StayFlo part, Bikash talks the viewer through what he's doing; the subtitles already show his lines.
As in Episode 3, his voice comes from **Gemini videos**: only their sound is used. The StayFlo part is longer than one 8-second clip, so it's split into **10 clips**.

**Recommended: let Claude sync it.** Save each Gemini video as it is, as the file named below, in `docs/sales/video/ep1/voice/` (create the `voice` folder), and tell Claude.
The build takes out the sound, trims the silence and joins the a/b halves. It places each part at the start of its scene, times the subtitles to his speech, and holds the screen if he talks a little longer.

**Timings** are given from the **start of the StayFlo part**, because the exact moment in `ep1.mp4` depends on how long your cartoon clips turn out. Once the cartoon clips are in, Claude can give you the exact timestamps in `ep1.mp4` if you'd rather sync by hand.

### Gemini chat setup (once)

Use the same setup message as **Episode 3, Step 5** (in `docs/sales/video/ep3/gemini-prompts.md`), with `bikash.jpeg` attached. If you still have that chat open, keep using it, so Bikash's voice stays the same across episodes.

### The 10 clips

**Clip 1 · the online booking on the tape chart** → save as `voice/screen1a.mp4` · from **+0.0 s** (6.4 s)

| Starts at | Window | Line |
|---|---|---|
| +0.0 | 2.4 s | बेकर दम्पतीको अनलाइन बुकिङ — २०४ मा आफैं बसिसकेको। |
| +2.4 | 4.0 s | कहाँबाट आयो? Booking.com बाट — मैले केही सार्नु परेन। |

```
Clip 1. Bikash speaks to camera at the desk, pleased, showing a friend.
He says exactly this, starting immediately, and finishes within 6.4 seconds:

बेकर दम्पतीको अनलाइन बुकिङ — दुई सय चारमा आफैं बसिसकेको।
कहाँबाट आयो? Booking.com बाट — मैले केही सार्नु परेन।

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 2 · only the online bookings** → save as `voice/screen1b.mp4` · from **+6.4 s** (4.2 s)

| Starts at | Window | Line |
|---|---|---|
| +6.4 | 4.2 s | OTA मात्र छान्दा — सबै अनलाइन बुकिङ एकैछिनमा। |

```
Clip 2. Bikash speaks to camera at the desk, a little impressed.
He says exactly this, starting immediately, and finishes within 4 seconds:

OTA मात्र छान्दा — सबै अनलाइन बुकिङ एकैछिनमा।

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 3 · the walk-in** → save as `voice/screen2a.mp4` · from **+10.6 s** (7.5 s)

| Starts at | Window | Line |
|---|---|---|
| +10.6 | 4.6 s | वाक-इन पाहुना आइन् — Deluxe कोठा, एक रात। |
| +15.2 | 2.9 s | हेर्नुस् — २०४ त बुक भइसकेको, दिनै मिल्दैन। |

```
Clip 3. Bikash speaks to camera at the desk, brisk, then pointing something out.
He says exactly this, starting immediately, and finishes within 7.5 seconds:

वाक-इन पाहुना आइन् — Deluxe कोठा, एक रात।
हेर्नुस् — दुई सय चार त बुक भइसकेको, दिनै मिल्दैन।

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 4 · the clean room** → save as `voice/screen2b.mp4` · from **+18.1 s** (3.2 s)

| Starts at | Window | Line |
|---|---|---|
| +18.1 | 3.2 s | फोहोर कोठा पनि मिल्दैन — सफा २१५ मा चेक-इन। |

```
Clip 4. Bikash speaks to camera at the desk, quick and satisfied.
He says exactly this, starting immediately, and finishes within 3.5 seconds:

फोहोर कोठा पनि मिल्दैन — सफा दुई सय पन्ध्रमा चेक-इन।

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 5 · room 311's folio** → save as `voice/screen3a.mp4` · from **+21.3 s** (4.7 s)

| Starts at | Window | Line |
|---|---|---|
| +21.3 | 2.7 s | कोठा ३११ — सारा मिचेलको फोलियो। |
| +24.0 | 2.0 s | भान्छाको डिनर आफैं बिलमा आइपुग्यो। |

```
Clip 5. Bikash speaks to camera at the desk, calm, then pleased.
He says exactly this, starting immediately, and finishes within 4.7 seconds:

कोठा तीन सय एघार — सारा मिचेलको फोलियो।
भान्छाको डिनर आफैं बिलमा आइपुग्यो।

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 6 · laundry and tax** → save as `voice/screen3b.mp4` · from **+26.0 s** (5.5 s)

| Starts at | Window | Line |
|---|---|---|
| +26.0 | 1.8 s | लुगा धुने पनि। |
| +27.9 | 3.7 s | हरेकमा सेवा शुल्क र VAT — आफैं हिसाब। |

```
Clip 6. Bikash speaks to camera at the desk, ticking things off happily.
He says exactly this, starting immediately, and finishes within 5.5 seconds:

लुगा धुने पनि।
हरेकमा सेवा शुल्क र VAT — आफैं हिसाब।

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 7 · the invoice and the wrong PAN** → save as `voice/screen4a.mp4` · from **+31.6 s** (6.0 s)

| Starts at | Window | Line |
|---|---|---|
| +31.6 | 4.1 s | अब कम्पनीको नाममा इनभ्वाइस। |
| +35.7 | 1.9 s | PAN मा एउटा अंक छुट्यो… |

```
Clip 7. Bikash speaks to camera at the desk, businesslike, then an "oops" on the last line.
He says exactly this, starting immediately, and finishes within 6 seconds:

अब कम्पनीको नाममा इनभ्वाइस।
PAN मा एउटा अंक छुट्यो…

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 8 · StayFlo stops it** → save as `voice/screen4b.mp4` · from **+37.6 s** (5.2 s)

| Starts at | Window | Line                                           |
| --------- | ------ | ---------------------------------------------- |
| +37.6     | 2.5 s  | StayFlo ले रोकिहाल्यो — PAN नौ अंकको हुनुपर्छ। |
| +40.1     | 2.7 s  | ठीक गरें — इनभ्वाइस नम्बर ५, कुनै नम्बर छुटेन। |

```
Clip 8. Bikash speaks to camera at the desk, relieved, then proud.
He says exactly this, starting immediately, and finishes within 5.5 seconds:

StayFlo ले रोकिहाल्यो — PAN नौ अंकको हुनुपर्छ।
ठीक गरें — इनभ्वाइस नम्बर पाँच, कुनै नम्बर छुटेन।

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 9 · every payment** → save as `voice/screen5.mp4` · from **+42.8 s** (7.0 s)

| Starts at | Window | Line |
|---|---|---|
| +42.8 | 3.8 s | आजका सबै भुक्तानी — नगद, कार्ड, बैंक, Fonepay — एकै ठाउँमा। |
| +46.5 | 3.3 s | जम्मा रु. ४३,९०२ — दराज मिलाउन एकछिन। |

```
Clip 9. Bikash speaks to camera at the desk, confident, clear on the total.
He says exactly this, starting immediately, and finishes within 7 seconds:

आजका सबै भुक्तानी — नगद, कार्ड, बैंक, Fonepay — एकै ठाउँमा।
जम्मा रुपैयाँ त्रिचालीस हजार नौ सय दुई — दराज मिलाउन एकछिन।

Only his voice: no music, no sound effects. No text on screen.
```

**Clip 10 · the dirty room** → save as `voice/screen6.mp4` · from **+49.8 s** (8.0 s)

| Starts at | Window | Line |
|---|---|---|
| +49.8 | 4.6 s | अर्को पाहुना — Standard कोठा। |
| +54.4 | 3.4 s | १०८ अझै Dirty — सफा नभई कसैलाई दिइँदैन। |

```
Clip 10. Bikash speaks to camera at the desk, calm, then firm and a little cheeky.
He says exactly this, starting immediately, and finishes within 8 seconds:

अर्को पाहुना — Standard कोठा।
एक सय आठ अझै Dirty — सफा नभई कसैलाई दिइँदैन।

Only his voice: no music, no sound effects. No text on screen.
```

---

## Step 6 · Refining the finished episode

Run the review after the cartoon scenes and Bikash's voice are in. Use the prompts in **Episode 3, Step 6**, changing only the description of the episode. For **6a**, replace the "How it's built" story bullet with:

```
- The story: one busy Friday evening, five mistakes, because the hotel's information lives in
  five places and is copied by hand: an online booking never copied into the register (room
  204 given away), a dinner slip that never reached the bill, a wrong PAN on a hand-written
  bill, NPR 3,200 short in the cash drawer, and a guest put into room 108 before it was
  cleaned. With StayFlo, everything is in one place and the couple checks in in two minutes.
```

and the title line with *Episode 1 of "Thapa Sir's Hotel" (थापा सरको होटल), "204's already taken!"*.
For **6b** and **6c**, use the same prompts with Episode 1's scene and file names (`shots/1.N.mp4`, `voice/screenN.mp4`).
