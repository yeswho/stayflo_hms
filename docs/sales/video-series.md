# थापा सरको होटल: the StayFlo video series

A short comedy series for hotel owners in Nepal, made with AI video and real StayFlo screens. **Nepali first, English later.**

This file holds everything needed to make it:
- the plan and who does what;
- the visual style and the prompt to paste into the AI video tool;
- the characters and their voices;
- the full script of all six episodes and a trailer;
- how to record the StayFlo screens;
- how to publish and send the episodes.

The stories come from [StayFlo-for-hotels.md](./StayFlo-for-hotels.md). The episodes use the same people and the same numbers, so a hotel owner who watches a video and then reads the document meets the same story twice.

---

## 1. The idea in one paragraph

**थापा सरको होटल** ("Thapa sir's hotel") is a series of 60–90 second vertical videos. Each episode:
- opens on one disaster at a small Kathmandu hotel, played as comedy by blocky game-avatar characters;
- then cuts to the real StayFlo screens solving it;
- ends with Mr. Thapa calmly drinking his tea, which is hot this time.

Each episode has the same characters, the same jokes and the same ending, so viewers come back for the next one.

**Recurring bits** (these make it a series rather than six ads):

| Bit | Nepali | English |
|---|---|---|
| Bikash's catchphrase when something goes wrong | "सर… एउटा सानो समस्या भयो।" | "Sir… there's a small problem." |
| Mr. Thapa's reply, every time | "सानो?!" | "*Small?!*" |
| The tea, in the problem half | "चिया पनि सेलायो।" | "Even my tea's gone cold." |
| The tea, in the StayFlo half | "चिया तातै छ।" | "The tea's still hot." |
| The switch to StayFlo | "उही होटल। StayFlo सँग।" | "Same hotel. With StayFlo." |
| The tagline, at the end | "StayFlo — होटल चलाउनुस्, टेन्सन होइन।" | "StayFlo: run the hotel, not the tension." |

---

## 2. Don't use Roblox: use our own blocky avatar world

The Roblox-style AI video (chunky game avatars, smooth plastic shading, bright simple worlds) is popular right now, but **Roblox itself can't be used to sell StayFlo**:
- the Roblox name, logo and characters belong to Roblox Corporation, and its [Terms of Use](https://www.roblox.com/info/terms) don't let anyone use them to advertise another product without its permission;
- a video that looks like real Roblox gameplay (its avatars, its interface, its famous default "noob" character) can be reported or taken down.

Many AI video tools also refuse brand names in prompts.

The general look belongs to no one: chunky low-poly characters with blocky limbs are a common game-art style. So the series uses **its own blocky avatar world**: a hotel in bright, smooth, low-poly 3D, with **our own avatar characters**: rectangular bodies, chunky block arms and legs, rounded heads with simple cartoon faces and real Nepali clothes. The world is clearly Nepali: dhaka topi, marigolds, prayer flags, carved windows, Dashain kites. It looks trendy, and the characters belong to you, so you can reuse them for years.

**Rules for every prompt:**
- Never write "Roblox", "Robux", "obby" or the name of any game in a prompt. The only place they appear is the negative prompt (§4), which tells the tool to stay away from them.
- Don't ask for the Roblox logo, a game interface (chat box, leaderboard, health bar, menu buttons), or the classic default avatar colours (yellow head, blue torso, green legs).
- No real brand logos, including the booking sites. Show "a booking website on a laptop", never Booking.com's logo.

---

## 3. The plan

### Episodes

Every episode is 60–90 seconds, vertical 9:16.

| # | Title (Nepali) | English | Problem | StayFlo screens |
|---|---|---|---|---|
| 0 | ट्रेलर | Trailer (30 s) | All six disasters in one quick montage | A flash of each screen |
| 1 | "२०४ त बुक भइसक्यो!" | "204's already taken!" | One evening, five mistakes | Tape chart, folio, PAN check, QR payment |
| 2 | "दुई दिन कि २ गते?" | "Two days, or the 2nd?" | A two-day training booked as one day, the wrong food, held rooms left empty | Event booking (BS/AD dates), venue calendar, meals and veg count, group block and release, one bill, function sheet |
| 3 | "रातको २ बजेको रिपोर्ट" | "The 2 a.m. report" | Hand-made night report, and the 42 vs 38 mistake | Night audit and its report |
| 4 | "एउटै हल, दुई बिहे!" | "One hall, two weddings!" | Hall booked twice, advance lost, rooms for relatives | Venues, quotation, advance, group block |
| 5 | "१०८ सफा भयो?!" | "Is 108 clean?!" | Housekeeping by shouting | Room status board, attendant's phone, maintenance |
| 6 | "आइतबार, नयाँ सुरुवात" | "A fresh start on Sunday" | Six years of Excel to type in | Import, branding, website, staff |

### The shape of every episode

| Time | Part | What happens |
|---|---|---|
| 0–3 s | **Hook** | The most absurd moment of the disaster, plus one line of text. This decides whether people keep watching. |
| 3–30 s | **The problem** | AI blocky avatar scenes with voices. Fast cuts, comedy. |
| ~30 s | **The switch** | The whole scene breaks into chunky blocks that spin and click back together; narrator: "उही होटल। StayFlo सँग।" |
| 30–70 s | **StayFlo** | Real screen recordings, zoomed in on what matters, with Nepali captions. |
| 70–80 s | **Payoff** | Back in the blocky avatar world: the problem is gone, and the tea is hot. |
| last 5–8 s | **End card** | Tagline, your name and number, "३० मिनेटको डेमो" (30-minute demo). |

### Who does what

| Step | Who | How |
|---|---|---|
| Scripts, prompts, captions | Claude (done: this file) | — |
| Character reference images | You | An AI image tool, using the character prompts in §5 |
| AI blocky avatar scenes | You | An AI video tool (Google Veo or Kling are the usual choices), using the shot prompts in §7 |
| Voices | You (and friends), or an AI voice tool | See §6 |
| Demo hotel in StayFlo | Claude | A seed script that creates "Thapa sir's hotel" with the story's rooms, guests and bookings |
| StayFlo screen recordings | Claude | Playwright scripts that drive the app (in English) and record each scene; re-recorded with one command if a screen changes |
| Editing | You, or Claude | CapCut (easiest), or a Remotion template Claude builds so all episodes share one layout (needs `brew install ffmpeg`) |
| Publishing and sending | You | §10 |

### Order of work

1. **Make the character reference images first**, before any video. Every later shot depends on them.
2. **Make episode 3 as the pilot.** It's the strongest story and tests every step.
3. Watch it, fix the style, then make episodes 1, 2, 4, 5 and 6.
4. Make the trailer last, from the best shots of all six.
5. **Make the English versions** once the Nepali ones are out: same shots and the same StayFlo screens, new voices and English captions.

---

## 4. The style prompt (paste at the start of every shot)

Write prompts in English; AI video tools follow English best. Only the spoken lines are in Nepali.

### Style block

```
STYLE: Bright, stylised 3D animation in a chunky low-poly game-avatar style. Characters are
original blocky avatars: a rectangular torso, chunky block arms and legs with simple hinged
movement, a rounded head with a simple cartoon face (dot or oval eyes, bold eyebrows, a
simple smile or open mouth) and clothes and accessories that are simple 3D shapes. Smooth,
slightly glossy plastic-like surfaces with flat, clean colours and soft gradients, no
detailed textures. The world is built from simple chunky shapes: a small family-run hotel in
Kathmandu, Nepal, with warm wood, red brick, carved Newari window frames, marigold garlands,
prayer flags and brass details, all in the same simplified style. Bright daylight or warm
evening light, soft shadows, cheerful saturated colours: warm wood brown, brick red, marigold
orange, cream and deep green. Comedic, exaggerated acting with bouncy, snappy game-like
animation (big jumps, arm flails, quick turns), like a funny game-video skit. Vertical 9:16
frame. Original character design. No text, no letters, no numbers, no logos, no game interface.
```

### Things to avoid (paste into "negative prompt" if the tool has one)

```
Roblox, Robux, Roblox logo, game interface, chat box, leaderboard, health bar, menu buttons,
yellow head with blue torso and green legs, voxel cubes, toy bricks, realistic humans,
photorealism, text, subtitles, letters, numbers, logos, watermarks,
brand names, distorted faces, extra limbs, blurry
```

### Why no text in the AI shots

AI video tools write garbled text. Every word on screen (captions, the hook line, numbers like "42" and "38") is added afterwards in the edit, where it's sharp and correct.

---

## 5. The characters

Make each character's **reference image** once, in an AI image tool:
- Use the style block plus the character prompt below.
- Ask for a *character sheet*: front, side and back views, plus three expressions.
- Keep the best one.

In every video shot, upload that image to the tool's character-reference feature (often called "ingredients", "elements" or "reference image"). This is what keeps Mr. Thapa looking like Mr. Thapa in every shot.

### Mr. Thapa (थापा सर), the owner

```
CHARACTER — MR. THAPA: an original blocky avatar, a man in his mid-50s, hotel owner. Rounded head,
warm brown skin, thick chunky grey-and-black moustache, rectangular black-framed glasses,
bushy grey eyebrows. Wears a traditional Nepali dhaka topi (a tall soft cap with a
multicolour geometric pattern), a navy-blue waistcoat over a white shirt, dark trousers.
Slightly wider torso than the others. Almost always holds a small white tea cup on a saucer.
Personality: kind, proud of his hotel, easily stressed, dramatic eyebrows.
```

**Signature acting:** pushes his glasses up when worried, freezes mid-sip when shocked, and his eyebrows jump off his head (a cartoon "pop") when he says "सानो?!".

### Bikash (बिकाश), the receptionist

```
CHARACTER — BIKASH: an original blocky avatar, a young man about 24, hotel receptionist.
Slim blocky body, rounded head, light brown skin, spiky black chunky hair, big round worried eyes.
Wears a maroon hotel uniform blazer with a small gold name badge, white shirt, a lanyard
with a key card, black trousers. Usually holding a phone or a pen.
Personality: hard-working, nervous, fast-talking, loyal; scratches the back of his head
when he has bad news.
```

**Signature acting:** a slow head-scratch before "सर… एउटा सानो समस्या भयो।", and a tiny victory fist-pump when StayFlo saves him.

### Maya Didi (माया दिदी), head of housekeeping

```
CHARACTER — MAYA: an original blocky avatar, a woman in her 40s, head of housekeeping. Rounded
head, brown skin, black chunky hair in a neat bun, small red tika on her forehead. Wears a teal
housekeeping tunic with a white apron, a walkie-talkie clipped to her belt, holds a
clipboard. Personality: firm, efficient, warm; her voice carries down every corridor.
```

### Supporting characters (only in their episode)

```
THE COUPLE (Ep 1): two young traveller avatars in hiking jackets with big backpacks,
one holding up a phone with a booking confirmation (screen glows, no readable text).

THE NIGHT AUDITOR'S COMPUTER / DESK (Ep 1, 3): a wooden front desk with a brass bell,
an old thick register book, a calculator, a pile of paper bill slips, a cash drawer.

THE WEDDING FAMILIES (Ep 4): two wedding parties of avatars, each with a groom on a decorated
white blocky horse, a brass band (panche baja) with trumpets and drums, women in red saris.

THE KITCHEN CHEF (Ep 1, 2, 4): a blocky avatar chef with a tall white hat and a big moustache,
in a steaming kitchen.

THE TRAVEL AGENT (Ep 2): a chatty avatar in his 40s with a neat side parting, a waistcoat
over a shirt, a phone always at his ear, a stack of papers and a calculator.

THE TRAINER AND TRAINEES (Ep 2): a trainer avatar in a blazer with a laser pointer and a
projector on a trolley; a group of trainee avatars, men and women, with name badges on
lanyards and laptops under their arms.

THE PASNI FAMILY (Ep 2): a baby in a tiny topi and a red outfit on a decorated chair with a
brass plate of rice; a smiling grandmother with a spoon; parents and relatives in festive
clothes; marigold garlands everywhere.

THE ATTENDANTS (Ep 5): two young housekeeping attendant avatars in teal tunics,
with a cleaning trolley.
```

---

## 6. The voices: the same voice in every episode

AI video tools make a **different** voice every time they generate speech, and their Nepali is unreliable. So **don't let the video tool do the talking.** Generate the shots silent, or with background sound only, and add the voices separately. The same voice files are then used in every episode.

### Option A: real people (best for Nepali, recommended)

Record yourself and two or three friends, always the **same person for the same character**. Real Nepali voices sound more believable to Nepali hotel owners than any AI. A phone in a quiet room, with a blanket around it to stop echo, is enough. Do one recording session per episode, all lines in order.

### Option B: an AI voice tool

Use a tool that lets you *design* a voice and **save** it, then reuse the saved voice for every line of that character. Check first that its Nepali sounds natural; play a sample to a Nepali speaker who hasn't heard it before.

### Lip-sync

Blocky avatars have simple cartoon mouths, so viewers forgive loose lip-sync. Either:
- use the video tool's lip-sync feature with the recorded voice; or
- keep the speaker's face half-turned, or cut to the listener while the line plays (easier, and it works well).

### Voice descriptions

Use these for casting friends, or for designing AI voices.

| Character | Voice |
|---|---|
| **Mr. Thapa** | Man, mid-50s. Warm, deep, slightly gravelly. Kathmandu Nepali, slow and dignified, until he panics, when it goes high and fast. Big sighs. |
| **Bikash** | Young man, early 20s. Quick, slightly high, nervous energy; mixes in English words ("sir", "system", "booking"). Drops to a guilty mumble for the catchphrase. |
| **Maya Didi** | Woman, 40s. Firm, loud, clear; a voice that carries down corridors. Warm when calm. |
| **Narrator** (the StayFlo voice) | Friendly, upbeat, confident, a little playful. Speaks clearly, not too fast. Could be you. |

### Sound

- **Music:** one short, cheerful theme in a Nepali folk style (madal and flute work well) for the blocky avatar scenes, and a calm, modern beat for the StayFlo screens. Use royalty-free music, or the editing tool's licensed library, and the **same tracks in every episode**.
- **Sound effects:** a desk bell "ding!" on every hook, a cartoon "pop" for Mr. Thapa's eyebrows, and a bright game-style "power-up" sound for the switch to StayFlo.

---

## 7. The episodes

How to read each shot:
- **Prompt**: what goes to the AI video tool (after the style block and the character prompts of whoever is in the shot);
- **Voice**: the lines, Nepali first, English below for the later version;
- **On screen**: text added in the edit.

Shots are 5–8 seconds, the length most AI video tools make well.

### Episode 0: Trailer (30 s)

**Hook text:** थापा सरको होटल — नयाँ सिरिज *(Thapa sir's hotel: a new series)*

| Time | Shot | Voice |
|---|---|---|
| 0–4 s | **Prompt:** Slow push-in on the blocky hotel exterior at dusk in a busy Kathmandu street, prayer flags, marigolds over the door, warm lights in the windows. | **Narrator:** "काठमाडौँको एउटा सानो होटल।" *(A small hotel in Kathmandu.)* |
| 4–8 s | **Prompt:** Mr. Thapa at a rooftop table proudly sips tea, then looks at the camera. | **Narrator:** "मालिक — थापा सर।" *(The owner: Thapa sir.)* |
| 8–11 s | **Prompt:** Bikash behind the front desk gives a nervous smile and a little wave. | **Narrator:** "रिसेप्सनिस्ट — बिकाश।" *(The receptionist: Bikash.)* |
| 11–20 s | Fast montage, 1.5 s each, from the episodes: two wedding bands colliding (Ep 4), papers flying off the desk at night (Ep 3), Maya shouting down a corridor (Ep 5), the couple with a phone and Bikash sweating (Ep 1), Mr. Thapa buried in printouts (Ep 6). | **Narrator:** "अनि हरेक दिन… एउटा नयाँ गल्ती।" *(And every day… a new mistake.)* |
| 20–24 s | **Prompt:** Bikash slowly scratches the back of his head, looking guilty, at Mr. Thapa. | **Bikash:** "सर… एउटा सानो समस्या भयो।" |
| 24–26 s | **Prompt:** Mr. Thapa freezes mid-sip; his eyebrows pop up off his head. | **Thapa:** "सानो?!" |
| 26–30 s | End card: StayFlo, "नयाँ एपिसोड हरेक हप्ता" *(a new episode every week)*, your name and number. | **Narrator:** "थापा सरको होटल। StayFlo सँग।" |

---

### Episode 1: "२०४ त बुक भइसक्यो!" ("204's already taken!")

**Story:** one busy Friday evening, five mistakes, all because the hotel's information lives in five places.
**Hook text:** एउटै साँझ। पाँच गल्ती। *(One evening. Five mistakes.)*

**The problem (0–32 s)**

**1.1 · 0–3 s · Hook**
- **Prompt:** Close-up: a young traveller couple at the front desk holding up a glowing phone toward the camera. Behind the desk, Bikash looks from the phone to an old thick register book and starts sweating big cartoon drops.
- **Voice:** *Couple:* "हामीले तीन हप्ता अगाडि नै बुक गरेका थियौँ!" *(We booked three weeks ago!)*
- **On screen:** गल्ती #१ *(Mistake #1)* · a desk-bell "ding!"

**1.2 · 3–8 s**
- **Prompt:** Bikash flips the register pages frantically; one page shows room 204 already circled. He scratches the back of his head and turns to Mr. Thapa, who has just walked in holding a tea cup.
- **Voice:** *Bikash:* "सर… एउटा सानो समस्या भयो।" / *Thapa:* "सानो?!"
- **On screen:** अनलाइन बुकिङ रजिस्टरमा सारिएन। *(The online booking was never copied into the register.)*

**1.3 · 8–13 s**
- **Prompt:** In the steaming kitchen, the chef pulls a crumpled paper slip from behind a spice jar and holds it up in horror.
- **Voice:** *Chef:* "३११ को डिनर बिल… यहाँ पो रहेछ!" *(Room 311's dinner slip… it was here all along!)*
- **On screen:** गल्ती #२ — बिलमा नपुगेको खाना *(Mistake #2: dinner that never reached the bill)*

**1.4 · 13–18 s**
- **Prompt:** Bikash hand-writes a bill in a carbon-copy bill book, then stops, scratches out a number, and tears the page out. A cartoon question mark floats above a stack of bills.
- **Voice:** *Bikash (mumbling):* "PAN नम्बर गलत लेखेछु…" *(I wrote the PAN number wrong…)*
- **On screen:** गल्ती #३ — गलत PAN, रद्द बिल नम्बर *(Mistake #3: wrong PAN, cancelled bill number)*

**1.5 · 18–23 s**
- **Prompt:** Late night. Bikash counts banknotes from the cash drawer twice, then stares at the calculator, which shows a minus sign (no digits). Clock hands at eleven.
- **Voice:** *Bikash:* "तीन हजार दुई सय कम… कहाँ गयो?" *(Three thousand two hundred short… where did it go?)*
- **On screen:** गल्ती #४ — दराजमा रु ३,२०० कम *(Mistake #4: NPR 3,200 short in the drawer)*

**1.6 · 23–28 s**
- **Prompt:** Morning. Maya opens the door of room 108 with her clipboard; a guest in pyjamas is already inside, sitting on an unmade bed full of used towels. Both scream.
- **Voice:** *Maya:* "यो कोठा त सफा नै भएको थिएन!" *(This room wasn't even cleaned!)*
- **On screen:** गल्ती #५ *(Mistake #5)*

**1.7 · 28–32 s**
- **Prompt:** Mr. Thapa sits alone at the desk under a pile of register, bill book, kitchen slips and a laptop, looking at his tea cup; steam stops rising from it.
- **Voice:** *Narrator:* "स्टाफको गल्ती होइन। जानकारी पाँच ठाउँमा छ — अनि हातले सार्नुपर्छ।" *(It's not the staff's fault. The information lives in five places, and it has to be copied by hand.)* / *Thapa (sighs):* "चिया पनि सेलायो।"

**1.8 · 32–35 s · The switch**
- **Prompt:** The whole lobby breaks into chunky blocks that spin and click back together into a neat, calm, tidy version of the same lobby.
- **Voice:** *Narrator:* "उही होटल। StayFlo सँग।"

**StayFlo (35–72 s)**, the app in English (the language hotels use it in), demo hotel; the captions and narration stay Nepali. **Narrator** over each:

| Time | Screen and action | Nepali caption | Voice (Narrator) |
|---|---|---|---|
| 35–43 s | **Tape chart.** The couple's booking-site booking sits on room 204, marked with its source. Zoom in. | बुकिङ साइटको बुकिङ आफैं आइपुग्छ। | "अनलाइन बुकिङ आफैं आइपुग्छ — कसैले सार्नु पर्दैन।" *(Online bookings arrive by themselves; nobody copies them.)* |
| 43–49 s | **Walk-in.** Bikash books a walk-in; only free rooms are offered, and 204 isn't one of them. | एउटै कोठा दुई पटक दिनै मिल्दैन। | "एउटै कोठा दुई पटक? सम्भवै छैन।" *(The same room twice? Impossible.)* |
| 49–56 s | **Folio of 311.** The dinner line and the laundry line, each with service charge and VAT. | खाना, लुगा धुने — सबै आफैं बिलमा। | "डिनर, लुगा धुने — सबै आफैं बिलमा। VAT र सेवा शुल्क पनि।" *(Dinner, laundry: all on the bill by itself. VAT and service charge too.)* |
| 56–62 s | **Invoice.** An 8-digit PAN is typed and refused with the 9-digit message; fixed, and the invoice is issued with the next number. | PAN ठीक नभए इनभ्वाइस बन्दैन। | "गलत PAN? इनभ्वाइस नै बन्दैन। नम्बर कहिल्यै छुट्दैन।" *(Wrong PAN? The invoice won't issue. No number is ever skipped.)* |
| 62–67 s | **Fonepay QR** on screen, then the payments report by method. | हरेक भुक्तानी, हरेक बिलसँग। | "हरेक भुक्तानी, कुन बिलमा — सबै देखिन्छ।" *(Every payment, against its bill.)* |
| 67–72 s | **Room status:** 108 shows Dirty in the room picker. | फोहोर कोठा दिनै सकिँदैन। | "फोहोर कोठा? डेस्कमै देखिन्छ।" *(A dirty room? The desk can see it.)* |

**Payoff (72–90 s)**

**1.8b · 72–80 s**
- **Prompt:** Evening, the calm tidy lobby. Bikash at the front desk with the laptop open turns to the viewer: he counts five things off on his fingers (the old register, the bill book, a kitchen slip, the cash drawer, Maya's clipboard, piled on a shelf behind him), then sweeps a hand over the laptop and grins.
- **Voice:** *Bikash:* "पहिले सबै कुरा पाँच ठाउँमा — हातले सार्नुपर्थ्यो! अब सबै StayFlo मा, एकै ठाउँ।" *(Everything used to live in five places, copied by hand! Now it's all in StayFlo, in one place.)*

**1.9 · 80–86 s**
- **Prompt:** The calm lobby. The couple gets a room key from a smiling Bikash and walks off happily with their backpacks. Bikash does a tiny victory fist-pump under the desk.
- **Voice:** *Bikash:* "दुई मिनेटमा चेक-इन!" *(Check-in in two minutes!)*

**1.10 · 86–90 s**
- **Prompt:** Mr. Thapa takes a sip of tea; it steams; he smiles with his eyes closed.
- **Voice:** *Thapa:* "चिया तातै छ।"

**End card (90–96 s):** see §8.

---

### Episode 2: "दुई दिन कि २ गते?" ("Two days, or the 2nd?")

**Story:**
- a travel agency phones: a 40-person training group, two nights, 20 rooms to hold, and the hall "दुई दिनको लागि" (for two days);
- Bikash writes "२ गते" (the 2nd of the month), so the hall is booked for **one** day only;
- on day two the trainees walk into the hall and find a family's pasni (a baby's rice-feeding ceremony) already there;
- the kitchen was told "40 lunches", so the chef made mutton curry for 40, and 15 of them are vegetarian;
- 4 of the 20 held rooms were never used, but the hotel turned walk-ins away all evening: "full!".

**Hook text:** दुई दिनको तालिम। एक दिनको हल। *(A two-day training. A one-day hall.)*

**The problem (0–33 s)**

**2.1 · 0–4 s · Hook**
- **Prompt:** Morning, the hotel's hall. A trainer avatar in a blazer wheels in a projector, followed by a line of trainee avatars with name badges and laptops. They stop dead: the hall is decorated with marigold garlands for a baby's rice-feeding ceremony. A baby in a tiny topi sits on a decorated chair with a brass plate of rice; the whole family turns to stare. The baby stares at the projector.
- **Voice:** *Trainer (confused, polite):* "माफ गर्नुस्… यहाँ तालिम हो नि, होइन?" *(Sorry… this is the training, isn't it?)*
- **On screen:** hook text

**2.2 · 4–9 s · Flashback**
- **Prompt:** A week earlier. Bikash on the desk phone, nodding fast, writing in the thick register with the receiver squeezed against his shoulder.
- **Voice:** *Travel agent (on the phone, fast):* "चालीस जना, बीस कोठा होल्ड, अनि हल — दुई दिनको लागि।" *(Forty people, hold twenty rooms, and the hall: for two days.)* / *Bikash:* "हजुर, दुई… गते!" *(Yes sir, the 2nd!)*
- **On screen:** close-up of his pen writing "२ गते" *(the 2nd)*. *(Add this text in the edit, not in the AI shot.)*

**2.3 · 9–14 s**
- **Prompt:** Back in the hall. The trainer holds his laser pointer next to the baby's chair; the baby's grandmother offers him a spoonful of rice. Bikash peeks round the door, scratches his head, and turns to Mr. Thapa, who arrives holding his tea cup.
- **Voice:** *Bikash:* "सर… एउटा सानो समस्या भयो।" / *Thapa:* "सानो?! हलमा पास्नी छ!" *(Small?! There's a pasni in the hall!)*

**2.4 · 14–20 s**
- **Prompt:** The kitchen. The chef proudly lifts the lid off a huge pot of mutton curry. A trainee at the serving window holds up a plate and shakes her head; behind her, a long line of trainees all raise their hands. The chef's moustache droops.
- **Voice:** *Trainee:* "हामी पन्ध्र जना शाकाहारी हौँ नि!" *(Fifteen of us are vegetarian, you know!)* / *Chef (booming, dramatic):* "कसैले भनेकै थिएन!" *(Nobody told me!)*

**2.5 · 20–26 s**
- **Prompt:** Night at the front desk. A tired walk-in traveller with a suitcase asks for a room; Bikash points sadly at a sign on the desk (glows, no readable text) and shakes his head. The camera pans up the corridor behind him: four doors with yellow sticky notes on them, rooms dark and empty.
- **Voice:** *Bikash:* "माफ गर्नुस्, होटल फुल छ।" *(Sorry, the hotel's full.)*
- **Voice:** *Narrator:* "चार कोठा होल्डमा — न टोली आयो, न अरूलाई बेचियो।" *(Four rooms on hold: the group never came for them, and nobody else could have them.)*

**2.6 · 26–30 s**
- **Prompt:** The travel agent bursts in at the desk with a stack of papers and a calculator. Mr. Thapa holds up the register, Bikash a crumpled kitchen slip, the chef a ladle: all three talk at once.
- **Voice:** *Travel agent:* "कति कोठा, कति खाना, कति हल… बिल खोई?" *(How many rooms, how many meals, how much hall… where's the bill?)*

**2.7 · 30–33 s**
- **Prompt:** Mr. Thapa sits alone on the hall steps, marigold petals in his hair from the pasni. He sips his tea; there's no steam.
- **Voice:** *Thapa (tired, slow):* "चिया पनि सेलायो।"

**2.8 · 33–36 s · The switch**
- **Prompt:** The whole scene breaks into chunky blocks that spin and click back together.
- **Voice:** *Narrator:* "उही होटल। StayFlo सँग।"

**StayFlo (36–74 s)**, the app in English, demo hotel; the captions and narration stay Nepali. **Narrator** over each:

| Time | Screen and action | Nepali caption | Voice (Narrator) |
|---|---|---|---|
| 36–43 s | **Venue calendar → the event.** The training sits on Everest Hall on both days; opened, each day has its own date, headcount and classroom layout. | दुई दिन भनेको दुई दिन। | "दुई दिनको तालिम? दुवै दिन, छुट्टाछुट्टै — क्यालेन्डरमै देखिन्छ।" *(A two-day training? Both days, separately: right on the calendar.)* |
| 43–50 s | **The clash.** A pasni is typed in for the training's second day in the same hall: saved as an enquiry it shows the overlap, and confirming it is refused. | एउटै हल, एउटै समय — दुई कार्यक्रम दिनै मिल्दैन। | "त्यही दिन, त्यही हल? StayFlo ले पहिल्यै रोक्छ।" *(Same day, same hall? StayFlo stops it first.)* |
| 50–56 s | **Event order sheet.** Both days with BS and AD dates, the classroom layout, 15 vegetarian and 25 chicken lunches with notes for the kitchen. | कति खाना, कति शाकाहारी — भान्छालाई स्पष्ट। | "कति जना, कति शाकाहारी, कति बजे — भान्छालाई सबै स्पष्ट।" *(How many, how many vegetarian, what time: all clear for the kitchen.)* |
| 56–63 s | **Group block.** The agency's 20 held rooms, 16 used; the 4 unused are released back on sale (8 room nights). | नचाहिएको होल्ड कोठा फेरि बिक्रीमा। | "बीस कोठा होल्ड, सोह्र प्रयोग — बाँकी फेरि बिक्रीमा।" *(Twenty held, sixteen used: the rest back on sale.)* |
| 63–69 s | **Estimate.** Hall, lunches, tea and projector on one estimate with service charge and VAT; the rooms' group linked to the event. | हल, खाना, कोठा — एउटै कार्यक्रममा। | "हल, खाना, चिया, कोठा — सबै एउटै कार्यक्रममा जोडिएको।" *(Hall, food, tea, rooms: all tied to one event.)* |
| 69–74 s | **Quotation** for the agency, with its PAN and both calendars, ready to print or save as PDF. | एजेन्सीलाई कोटेसन — एक क्लिकमा। | "एजेन्सीलाई कोटेसन — एक क्लिकमा।" *(The agency's quotation, in one click.)* |

**Payoff (74–92 s)**

**2.8b · 74–82 s**
- **Prompt:** Evening at the tidy front desk, the laptop open. Bikash, relaxed, talks to the camera like a friend: he holds up two fingers, then taps the laptop, grinning.
- **Voice:** *Bikash:* "पहिले 'दुई दिन' लेख्दा '२ गते' भयो! अब मिति, हल, खाना, कोठा — सबै StayFlo मा, एकै ठाउँ।" *(Before, I wrote "two days" as "the 2nd"! Now dates, hall, food, rooms: all in StayFlo, in one place.)*

**2.9 · 82–88 s**
- **Prompt:** Day two in the hall, set up in neat classroom rows. The trainer presents; the trainees applaud. Through the open door, in the garden, the pasni family celebrates happily under the marigolds on their own day, and the baby waves.
- **Voice:** *Trainer:* "दोस्रो दिन पनि ठ्याक्कै समयमा!" *(Day two, right on time as well!)*

**2.10 · 88–92 s**
- **Prompt:** Mr. Thapa in the calm lobby lifts his tea cup; it steams generously. He takes a slow sip and smiles under his moustache.
- **Voice:** *Thapa (warm, content):* "चिया तातै छ।"

**End card (92–98 s):** see §8.

**Characters in this episode:** Mr. Thapa, Bikash, the chef (Ep 1 sheet), and new: the travel agent, the trainer with his trainees, and the pasni family (see §5).

---

### Episode 3: "रातको २ बजेको रिपोर्ट" ("The 2 a.m. report"), the pilot

**Story:** Bikash closes the day by hand every night. Last month he reported 42 rooms sold when it was 38, and Mr. Thapa turned away a group of 10.
**Hook text:** रातको २ बजे। बिकाश अझै हिसाब गर्दैछ। *(2 a.m. Bikash is still doing the accounts.)*

**The problem (0–33 s)**

**3.1 · 0–3 s · Hook**
- **Prompt:** Night. Bikash at the front desk under one warm lamp, surrounded by towers of paper slips, a calculator and the thick register; eyes red, hair messy. The wall clock's hands point to two. He mumbles to himself.
- **Voice:** *Bikash:* "बयालीस कि अठतीस… बयालीस कि अठतीस…" *(Forty-two or thirty-eight… forty-two or thirty-eight…)*
- **On screen:** hook text · desk bell "ding!"

**3.2 · 3–9 s**
- **Prompt:** Bikash tiptoes down a dark hotel corridor with a torch, pressing his ear to each door, counting on his fingers.
- **Voice:** *Narrator:* "हरेक रात, बिकाश हरेक तलामा गएर कोठा गन्छ — किनकि रजिस्टर सधैं ठीक हुँदैन।" *(Every night Bikash walks every floor counting rooms, because the register isn't always right.)*

**3.3 · 9–15 s**
- **Prompt:** Back at the desk: Bikash sorts banknotes, card slips and QR receipts into piles; a gust from a fan blows the piles into the air like confetti.
- **Voice:** *Bikash:* "नगद, कार्ड, QR, बैंक… अनि यो पचास रुपैयाँ कहाँबाट आयो?!" *(Cash, card, QR, bank… and where did this fifty rupees come from?!)*

**3.4 · 15–20 s**
- **Prompt:** Bikash writes a report by hand on a single page, yawning hugely, then photographs it with his phone; the flash lights up his tired face.
- **Voice:** *Narrator:* "अनि रिपोर्ट? हातले लेख्ने, फोटो खिच्ने, थापा सरलाई पठाउने।" *(And the report? Write it by hand, take a photo, send it to Thapa sir.)*

**3.5 · 20–26 s · Flashback**
- **Prompt:** Warm sepia flashback, "last month". Mr. Thapa on his phone, polite and apologetic, bowing slightly, then hanging up.
- **Voice:** *Thapa (on phone):* "माफ गर्नुहोस्, यो हप्ता होटल फुल छ।" *(Sorry, the hotel's full this week.)*
- **On screen:** गत महिना… *(Last month…)*

**3.6 · 26–30 s**
- **Prompt:** Still sepia. Mr. Thapa looks at the register; his tea cup slips from his hand and freezes mid-air. Bikash scratches the back of his head.
- **Voice:** *Bikash:* "सर… एउटा सानो समस्या भयो। बयालीस होइन… अठतीस रहेछ।" *(Sir… there's a small problem. It wasn't forty-two… it was thirty-eight.)*
- **On screen:** रिपोर्टमा ४२। साँच्चै ३८। *(Report: 42. Real: 38.)*

**3.7 · 30–33 s**
- **Prompt:** Mr. Thapa's eyebrows pop off his head.
- **Voice:** *Thapa:* "सानो?! दस जनाको ग्रुप फर्काएँ मैले!" *(Small?! I turned away a group of ten!)*

**3.8 · 33–36 s · The switch**
- **Prompt:** The whole scene breaks into chunky blocks that spin and click back together into a calm, tidy desk at midnight.
- **Voice:** *Narrator:* "उही होटल। StayFlo सँग।"

**StayFlo (36–72 s)**

| Time | Screen and action | Nepali caption | Voice (Narrator) |
|---|---|---|---|
| 36–46 s | **Night audit, pre-checks.** Slowly scroll the list: arrivals not yet in, guests due out but still here, bills that don't balance, payments waiting. | दिनभरका सबै अधुरा काम — एकै ठाउँमा। | "राति बाह्र बजे, बिकाशले नाइट अडिट खोल्छ। दिनभरका सबै अधुरा काम — एकै ठाउँमा।" *(At midnight Bikash opens Night audit. Every loose end of the day, in one place.)* |
| 46–51 s | Resolve one item; acknowledge another with a reason. | मिलाउनुस्, वा कारण लेख्नुस्। | "मिलाउने, वा किन पर्खने भनेर लेख्ने।" *(Fix it, or note why it can wait.)* |
| 51–61 s | Press **Run**. The steps tick off one by one: no-shows, room charges, accounts, close day, housekeeping tasks, report. | बाँकी काम StayFlo आफैं गर्छ। | "अनि बाँकी? StayFlo आफैं गर्छ — कोठाको शुल्क, हिसाब मिलान, नयाँ दिन, अनि रिपोर्ट।" *(The rest? StayFlo does it: room charges, balanced books, a new day, and the report.)* |
| 61–68 s | **The night audit report.** Zoom in on rooms sold 34 of 40, then payments by method. | रिपोर्ट आफैं बन्छ — दिनभरको रेकर्डबाट। | "रिपोर्ट दिनभरको रेकर्डबाटै बन्छ। गलत हुनै सक्दैन।" *(The report is made from the day's own records. It can't be wrong.)* |
| 68–72 s | The same report opened on a phone. | जहाँ भए पनि, फोनमै। | "थापा सरको फोनमै।" *(Right on Thapa sir's phone.)* |

**Payoff (72–92 s)**

**3.8b · 72–80 s**
- **Prompt:** 12:20 at night, the tidy front desk with the laptop open. Bikash leans back, relaxed, and talks to the viewer: he thumbs over his shoulder at the old register on a shelf, then taps the laptop proudly, closes it and picks up his scooter helmet.
- **Voice:** *Bikash:* "पहिले रातभर कोठा गन्थें, पैसा मिलाउँथें — अनि पनि रिपोर्ट गलत! अब StayFlo ले सबै आफैं मिलाउँछ, रिपोर्ट ठ्याक्कै।" *(I used to count rooms and match the money all night, and the report was still wrong! Now StayFlo matches everything itself, and the report is exact.)*

**3.9 · 80–85 s**
- **Prompt:** 12:30 at night. Bikash, fresh and smiling, puts on a chunky helmet and rides off on a small blocky scooter, waving back at the hotel.
- **Voice:** *Bikash:* "सर, म घर गएँ है! साढे बाह्र बजे!" *(Sir, I'm off home! At half past twelve!)*

**3.10 · 85–92 s**
- **Prompt:** Sunrise over Kathmandu rooftops and distant white mountains. Mr. Thapa on the hotel roof in a cosy shawl looks at his phone (screen glows, no readable text), smiles, sips steaming tea.
- **Voice:** *Thapa:* "चालीसमा चौँतीस कोठा। हरेक पैसाको हिसाब। …चिया तातै छ।" *(Thirty-four of forty rooms. Every rupee accounted for. …The tea's still hot.)*

**End card (84–90 s).**

---

### Episode 4: "एउटै हल, दुई बिहे!" ("One hall, two weddings!")

**Story:**
- the hall was given to two parties on the same evening;
- the kitchen heard about lunch for 300 two days before;
- the advance was lost in a notebook;
- relatives couldn't get rooms.

**Hook text:** एउटै साँझ। एउटै हल। दुई जन्ती। *(Same evening. Same hall. Two wedding processions.)*

**The problem (0–33 s)**

**4.1 · 0–4 s · Hook**
- **Prompt:** Two wedding processions arrive at the same banquet-hall door from opposite sides, each with a groom on a decorated white blocky horse and a brass band. The two bands play louder and louder at each other; the horses stare.
- **Voice:** (band music clash, no lines)
- **On screen:** hook text

**4.2 · 4–9 s**
- **Prompt:** Bikash flips through a battered diary; the same date has two bookings scribbled over each other. He scratches his head and turns to Mr. Thapa.
- **Voice:** *Bikash:* "सर… एउटा सानो समस्या भयो।" / *Thapa:* "सानो?! दुई वटा बिहे!" *(Small?! Two weddings!)*

**4.3 · 9–15 s**
- **Prompt:** In the kitchen, the chef reads a note and his tall hat shoots up in shock; behind him, a mountain of uncut vegetables.
- **Voice:** *Chef:* "तीन सय जनाको खाना? पर्सि?!" *(Food for three hundred? The day after tomorrow?!)*

**4.4 · 15–21 s**
- **Prompt:** Mr. Thapa searches drawers and under the desk for a small notebook; papers fly out; the bride's mother taps her foot.
- **Voice:** *Bride's mother:* "हामीले पचास हजार एडभान्स दिएका थियौँ नि!" *(We paid a fifty-thousand advance, you know!)* / *Thapa:* "कुन कापीमा लेखेको थियो…" *(Which notebook did I write it in…)*

**4.5 · 21–27 s**
- **Prompt:** A group of relatives with suitcases from Pokhara stands outside the hotel at night; a small sign on the door glows (no text) and Bikash shakes his head apologetically.
- **Voice:** *Narrator:* "पच्चीस कोठा, पच्चीस नाममा छुट्टाछुट्टै बुक — बीचमै होटल फुल।" *(25 rooms, booked one by one under 25 names, and the hotel sold out in between.)*

**4.6 · 27–33 s**
- **Prompt:** Mr. Thapa sits on the hall steps in the middle of the chaos, holding a cold tea cup with no steam.
- **Voice:** *Thapa:* "चिया पनि सेलायो।"

**4.7 · 33–36 s · The switch**
- **Voice:** *Narrator:* "उही होटल। StayFlo सँग।"

**StayFlo (36–76 s)**

| Time | Screen and action | Nepali caption | Voice (Narrator) |
|---|---|---|---|
| 36–43 s | **Venue calendar.** Try to confirm a second event at the same time: refused, naming the first event. | एउटै हल, दुई पटक? मिल्दैन। | "एउटै हल, एउटै समय, दुई बुकिङ? StayFlo ले मान्दैन।" *(Same hall, same time, two bookings? StayFlo won't allow it.)* |
| 43–48 s | The family isn't sure yet: put the hall on **hold** until a date. | पक्का नभएसम्म, होल्डमा। | "पक्का नभएसम्म, मितिसम्म होल्ड।" *(Not sure yet? Hold it until a date.)* |
| 48–55 s | **Meals and packages**: lunch and dinner for 300; the NGO training with tea and snacks per day. | खाना, प्याकेज, दिन-दिनको फरक। | "खाना, प्याकेज — हरेक दिनको छुट्टै।" *(Meals and packages, different each day.)* |
| 55–61 s | **Price breakdown**, then the printed **quotation**. | पूरा हिसाब, छापेर हातमा। | "पूरा हिसाब — VAT सहित — छापेर परिवारको हातमा।" *(The full breakdown, with VAT, printed for the family.)* |
| 61–65 s | **Advance** recorded on the event's account. | एडभान्स कहिल्यै हराउँदैन। | "एडभान्स? कापीमा होइन, कार्यक्रमको आफ्नै खातामा।" *(The advance? Not in a notebook: on the event's own account.)* |
| 65–72 s | **Group block**: 25 rooms held at the group price with a release date; add a relative's name to the rooming list. | २५ कोठा, आफन्तका लागि छुट्याइयो। | "पच्चीस कोठा आफन्तका लागि छुट्याइयो। नाम आउँदै गए, थप्दै जाने।" *(25 rooms held for the relatives. Add names as they come.)* |
| 72–76 s | **Kitchen screen**, catering side: "Wedding · Banquet Hall · Lunch 12:30 · 300 plates". | भान्सामा पहिल्यै थाहा। | "भान्सालाई पहिल्यै थाहा।" *(The kitchen knows ahead of time.)* |

**Payoff (76–86 s)**

**4.8 · 76–82 s**
- **Prompt:** One beautiful wedding in the decorated hall, marigolds everywhere, guests dancing to the brass band; the chef carries out a huge tray of food, beaming.
- **Voice:** (music)

**4.9 · 82–86 s**
- **Prompt:** Mr. Thapa dances a little, then sips steaming tea with a big smile.
- **Voice:** *Thapa:* "चिया तातै छ।"

**End card (86–92 s).**

---

### Episode 5: "१०८ सफा भयो?!" ("Is 108 clean?!")

**Story:** housekeeping runs on a printed list, shouting and phone calls from the desk.
**Hook text:** "१०८ सफा भयो?!" — दिनको पचासौँ पटक। *("Is 108 clean?!", for the fiftieth time today.)*

**The problem (0–28 s)**

**5.1 · 0–3 s · Hook**
- **Prompt:** Maya stands at one end of a long hotel corridor and shouts; the shout visibly echoes as cartoon sound rings bouncing off every door.
- **Voice:** *Maya:* "एक सय आठ सफा भयो?!" *(Is one-oh-eight clean?!)*

**5.2 · 3–9 s**
- **Prompt:** Maya's walkie-talkie and the desk phone both ring at once; Bikash is on the phone at the desk, Maya answers in the corridor, they talk over each other.
- **Voice:** *Bikash:* "दिदी, १०८ को गेस्ट आइसक्नुभयो!" *(Didi, 108's guest is already here!)* / *Maya:* "अझै सफा भएको छैन!" *(It's not clean yet!)*

**5.3 · 9–15 s**
- **Prompt:** Two attendants with a cleaning trolley stand confused in front of a crumpled printed list, pointing in opposite directions.
- **Voice:** *Attendant:* "दिदी, मेरो लिस्टमा २१५ छ कि छैन?" *(Didi, is 215 on my list or not?)*

**5.4 · 15–22 s**
- **Prompt:** In room 215 a blocky air conditioner coughs out a puff of black smoke. A new guest walks in with a suitcase, sees it, and walks straight back out.
- **Voice:** *Narrator:* "बिग्रेको AC — तर कोठा अझै बिक्रीमा।" *(A broken AC, but the room's still on sale.)*

**5.5 · 22–28 s**
- **Prompt:** Maya sits on the cleaning trolley, exhausted; Bikash scratches his head nearby.
- **Voice:** *Bikash:* "दिदी… एउटा सानो समस्या भयो।" / *Maya:* "सानो?!" *(Maya steals Thapa's line; Mr. Thapa peeks in from the doorway, nodding.)*

**5.6 · 28–31 s · The switch**
- **Voice:** *Narrator:* "उही होटल। StayFlo सँग।"

**StayFlo (31–68 s)**

| Time | Screen and action | Nepali caption | Voice (Narrator) |
|---|---|---|---|
| 31–39 s | **Room status board**: clean, dirty, inspected, against vacant, occupied, due out, arriving. | सबै कोठाको अवस्था — एकै नजरमा। | "हरेक कोठाको अवस्था — डेस्क र हाउसकिपिङ, दुवैले एकै नजरमा।" *(Every room's status: the desk and housekeeping see it at a glance.)* |
| 39–45 s | **Today's tasks**, made overnight; Maya splits them between attendants in one click. | आजको काम, एक क्लिकमा बाँडियो। | "आजको काम, राति नै तयार। एक क्लिकमा बाँडियो।" *(Today's tasks, ready overnight. Split in one click.)* |
| 45–53 s | **Attendant's phone view**: Start, then Done. | फोनमै — सुरु, सकियो। | "आफ्नो फोनमै — सुरु, सकियो।" *(On their own phone: start, done.)* |
| 53–58 s | Back on the desk: 108 turns **Clean** at once. | डेस्कमा तुरुन्तै देखिन्छ। | "सकियो थिच्यो — डेस्कमा तुरुन्तै सफा।" *(Tap done: clean at the desk instantly.)* |
| 58–68 s | **Needs maintenance** on 215, then a ticket opens and the room goes **out of order**. | बिग्रेको कोठा बिक्रीमा जाँदैन। | "बिग्रेको AC? टिकट खुल्छ, कोठा बिक्रीबाट हट्छ।" *(Broken AC? A ticket opens and the room comes off sale.)* |

**Payoff (68–78 s)**

**5.7 · 68–74 s**
- **Prompt:** A calm, quiet corridor; attendants work smoothly, each glancing at a phone. Maya walks by with a gentle smile, walkie-talkie silent.
- **Voice:** *Maya:* "अब कोही कराउँदैन।" *(Now nobody shouts.)*

**5.8 · 74–78 s**
- **Prompt:** Maya and Mr. Thapa clink steaming tea cups at the end of the corridor.
- **Voice:** *Both:* "चिया तातै छ!"

**End card (78–84 s).**

---

### Episode 6: "आइतबार, नयाँ सुरुवात" ("A fresh start on Sunday")

**Story:** Mr. Thapa wants to switch, but has six years of Excel, 40 rooms, 80 dishes and bookings until April. Nobody has to type it in.
**Hook text:** छ वर्षको एक्सेल। कसले टाइप गर्ने? *(Six years of Excel. Who's going to type it in?)*

**The problem (0–22 s)**

**6.1 · 0–4 s · Hook**
- **Prompt:** Mr. Thapa's office: a teetering mountain of printed spreadsheets and folders reaching the ceiling. Bikash peeks from behind it, sees the size, and faints dramatically onto a chair.
- **Voice:** *Thapa:* "छ वर्षको गेस्ट, चालीस कोठा, असी वटा मेनु… कसले टाइप गर्ने?!" *(Six years of guests, forty rooms, eighty menu items… who's going to type it all?!)*

**6.2 · 4–10 s**
- **Prompt:** Mr. Thapa imagines it in a thought-bubble: an old, grey Bikash still typing at a computer, cobwebs on the keyboard.
- **Voice:** *Narrator:* "नयाँ सिस्टम भनेको — महिनौँ टाइप गर्ने?" *(A new system means months of typing?)*

**6.3 · 10–16 s**
- **Prompt:** Mr. Thapa looks at his plain, handwritten bill with no logo, then at the rival hotel's shiny website on a laptop (no logos, no text).
- **Voice:** *Thapa:* "न लोगो, न वेबसाइट…" *(No logo, no website…)*

**6.4 · 16–22 s**
- **Prompt:** Bikash wakes up, scratches his head.
- **Voice:** *Bikash:* "सर… एउटा सानो समस्या भयो — अब कसरी सुरु गर्ने?" *(Sir… small problem: how do we even start?)* / *Thapa:* "सानो?!"

**6.5 · 22–25 s · The switch**
- **Voice:** *Narrator:* "एक आइतबार। StayFlo सँग।" *(One Sunday. With StayFlo.)*

**StayFlo (25–70 s)**, with a time-of-day label in each corner: बिहान *(morning)*, दिउँसो *(afternoon)*, साँझ *(evening)*

| Time | Screen and action | Nepali caption | Voice (Narrator) |
|---|---|---|---|
| 25–32 s | **Setup**: hotel details, room types, rooms, rate, taxes (VAT and service charge already filled in). | बिहान: होटल सेटअप। | "बिहान — होटलको विवरण, कोठा, रेट। VAT र सेवा शुल्क पहिल्यै भरिएको।" *(Morning: hotel details, rooms, rates. VAT and service charge already filled in.)* |
| 32–42 s | **Import**: upload the Excel file; columns matched; BS dates read; the summary "40 rooms, 2,316 guests, 87 bookings, 80 menu items, 3 rows with a problem". | एक्सेल जस्ताको तस्तै। | "एक्सेल जस्ताको तस्तै हाल्नुस्। बीएस मिति पनि बुझ्छ। सेभ गर्नु अघि हरेक लाइन जाँच्छ।" *(Upload Excel as it is. It even reads BS dates. Every row is checked before saving.)* |
| 42–46 s | Fix the 3 rows, then save. | ३ लाइन मिलाउनुस्, सकियो। | "तीन लाइन मिलायो — सकियो।" *(Fix three rows, done.)* |
| 46–52 s | **Branding**: upload the logo; it appears on the invoice. | दिउँसो: तपाईंको लोगो, हरेक बिलमा। | "दिउँसो — होटलको लोगो, हरेक इनभ्वाइसमा।" *(Afternoon: the hotel's logo on every invoice.)* |
| 52–62 s | **Website**: choose a template, add photos, write in Nepali and English, publish; show the live site with prices. | आफ्नै वेबसाइट — कोड बिना। | "आफ्नै वेबसाइट — कोड बिना। कोठा र रेट StayFlo बाटै। पाहुनाले सिधै बुक गर्छन्।" *(Your own website, no code. Rooms and prices from StayFlo. Guests book directly.)* |
| 62–66 s | **Staff invites** with roles. | साँझ: टिम तयार। | "साँझ — स्टाफलाई आफ्नो काम अनुसार पहुँच।" *(Evening: each person gets access for their job.)* |
| 66–70 s | **Room QR codes** printed as a sheet. | हरेक कोठामा QR मेनु। | "हरेक कोठामा QR मेनु।" *(A QR menu in every room.)* |

**Payoff (70–82 s)**

**6.6 · 70–76 s**
- **Prompt:** Monday morning, bright sun. The whole team stands in the tidy lobby: Mr. Thapa, Bikash, Maya, the chef and the attendants, all smiling. The paper mountain is gone; one small plant stands where it was.
- **Voice:** *Narrator:* "सोमबार बिहान — होटल StayFlo मा।" *(Monday morning: the hotel runs on StayFlo.)*

**6.7 · 76–82 s**
- **Prompt:** Everyone raises a steaming tea cup at once, toward the camera.
- **Voice:** *All:* "चिया तातै छ!"

**End card (82–90 s):** this episode's end card adds "३० दिन निःशुल्क ट्रायल" *(30-day free trial)*.

---

### Spare episode: "दशैं आयो, रेट खोई?" ("Dashain's here, where are the prices?")

*Replaced as Episode 2 by the training story; kept for a later episode. Its shots are numbered D.1–D.10.*

**Story:** revenue is down, Dashain is coming, and Mr. Thapa changes prices by hand everywhere, by phone and by guesswork.
**Hook text:** दशैंमा कोठा सस्तोमा बिक्यो। फेरि। *(The rooms sold cheap at Dashain. Again.)*

**The problem (0–33 s)**

**D.1 · 0–3 s · Hook**
- **Prompt:** Mr. Thapa looks at a laptop showing a bar chart of chunky 3D bars; the bars shrink and drop one by one. His tea cup trembles.
- **Voice:** *Thapa:* "यो महिनाको कमाइ… गत वर्षभन्दा कम?!" *(This month's earnings… less than last year?!)*

**D.2 · 3–8 s**
- **Prompt:** Through the window, blocky kites fly over Kathmandu rooftops and a tall bamboo Dashain swing (linge ping) sways. Mr. Thapa looks out, worried.
- **Voice:** *Narrator:* "दशैं तीन हप्तामा। गत वर्ष, होटल पहिलो हप्तामै फुल — सस्तो रेटमा।" *(Dashain in three weeks. Last year the hotel was full in the first week, at cheap prices.)*

**D.3 · 8–13 s**
- **Prompt:** Across the street, a rival hotel owner with sunglasses counts a big stack of money and winks at Mr. Thapa. Mr. Thapa's moustache droops.
- **Voice:** *Narrator:* "छेउको होटलले चालीस प्रतिशत बढी लियो।" *(The hotel next door charged 40% more.)*

**D.4 · 13–19 s**
- **Prompt:** Fast comedy montage: Mr. Thapa typing on one laptop, then a second laptop, then a third, each showing a different generic booking website (no logos), sweat flying, glasses sliding down his nose.
- **Voice:** *Thapa (muttering fast):* "यो साइटमा रेट बढाएँ… त्यो साइटमा… अनि त्यो… अनि…" *(Raised it on this site… that site… and that one… and…)*
- **On screen:** एउटा साइट बिर्सियो। *(One site forgotten.)*

**D.5 · 19–24 s**
- **Prompt:** Mr. Thapa shouts into an old desk phone; Bikash at the front desk holds the receiver away from his ear and scribbles on a printed rate card.
- **Voice:** *Thapa:* "बिकाश! नयाँ रेट लेख!" *(Bikash! Write down the new prices!)*

**D.6 · 24–29 s**
- **Prompt:** A different, sleepy receptionist on another shift answers a guest call cheerfully, reading from an old rate card. Behind him, Bikash's new rate card sits forgotten on a shelf.
- **Voice:** *Receptionist:* "हजुर, पुरानै रेट हो — दुई हजार पाँच सय!" *(Yes sir, it's the old price: two thousand five hundred!)*

**D.7 · 29–33 s**
- **Prompt:** Bikash slowly scratches his head at Mr. Thapa; Mr. Thapa freezes mid-sip, eyebrows pop.
- **Voice:** *Bikash:* "सर… एउटा सानो समस्या भयो।" / *Thapa:* "सानो?!"

**D.8 · 33–36 s · The switch**
- **Prompt:** The whole scene breaks into chunky blocks that spin and click back together.
- **Voice:** *Narrator:* "उही होटल। StayFlo सँग।"

**StayFlo (36–74 s)**

| Time | Screen and action | Nepali caption | Voice (Narrator) |
|---|---|---|---|
| 36–45 s | **Rate grid.** Select the Dashain dates; raise prices for all of them at once. | दशैंका सबै रात — एकैचोटि। | "दशैंका सबै रातको रेट — एकैचोटि।" *(Every Dashain night's price, in one go.)* |
| 45–50 s | **Restrictions:** a 2-night minimum stay on the busiest nights. | व्यस्त रातमा कम्तीमा २ रात। | "व्यस्त रातमा कम्तीमा दुई रात।" *(Two-night minimum on the busy nights.)* |
| 50–59 s | **Price rules:** create "70% sold → +15%" and "booked ≤ 2 days before → +10%". | होटल भरिँदै गए, रेट आफैं बढ्छ। | "होटल भरिँदै गयो भने रेट आफैं बढ्छ। अन्तिम घडीको बुकिङमा पनि।" *(As the hotel fills, prices rise by themselves. For last-minute bookings too.)* |
| 59–64 s | **Floor and ceiling**: −20% / +40%. | तल र माथिको सीमा तपाईं आफैं। | "तल कति, माथि कति — सीमा तपाईंकै।" *(How low, how high: your limits.)* |
| 64–70 s | **Preview:** what the rule changes over the next 60 nights. | सुरु गर्नु अघि नै हेर्नुस्। | "सुरु गर्नु अघि नै, के बदलिन्छ हेर्नुस्।" *(See what changes before you switch it on.)* |
| 70–74 s | Split screen: the same new price on the front desk and the hotel website. | डेस्क, वेबसाइट, बुकिङ साइट — सबैतिर। | "डेस्क, वेबसाइट, बुकिङ साइट — सबैतिर एकैचोटि।" *(Desk, website, booking sites: everywhere at once.)* |

**Payoff (74–84 s)**

**D.9 · 74–80 s**
- **Prompt:** Dashain day. Mr. Thapa with a red tika on his forehead and jamara in his cap flies a kite on the rooftop with his family, laughing.
- **Voice:** *Thapa:* "यो दशैं, म परिवारसँग।" *(This Dashain, I'm with my family.)*

**D.10 · 80–84 s**
- **Prompt:** He sits down and sips steaming tea, kite string in the other hand.
- **Voice:** *Thapa:* "चिया तातै छ।"

**End card (84–90 s).**

---

## 8. The end card (every episode)

**Visual:** a plain warm-linen background, with Mr. Thapa's blocky tea cup steaming in one corner (a single AI still, reused).

**On screen:**

```
StayFlo
होटल चलाउनुस्, टेन्सन होइन।

आफ्नै होटलमा ३० मिनेटको डेमो
Yeshu Shah · 9766540865
```

**Voice (Narrator):** "StayFlo — होटल चलाउनुस्, टेन्सन होइन। आफ्नै होटलमा तीस मिनेटको डेमोका लागि, अहिल्यै फोन गर्नुहोस्।" *(StayFlo: run the hotel, not the tension. For a 30-minute demo at your own hotel, call now.)*

---

## 9. Recording the StayFlo screens

Claude will:
1. **Create a demo hotel in StayFlo** with the story's details:
   - 40 rooms, including 108, 204, 215 and 311;
   - guests: the couple, the NGO, the wedding family and relatives;
   - a booking-site booking on 204;
   - room service and laundry on 311;
   - Dashain dates with prices;
   - the wedding and the NGO training;
   - a 25-room group block;
   - a day ready for night audit with 34 of 40 rooms sold;
   - staff named Bikash and Maya.
2. **Write a recording script for each episode.** It drives the real app in **English**, as hotels use it, moves at a calm human pace, pauses on each point, and saves one clip per table row above.
3. **Record once:** the app is shown in English in both the Nepali and the English episodes; only the captions and voices change.

**Done so far: Episode 1.** Its six StayFlo clips (`ep1-01-tape-chart` … `ep1-06-dirty-room`) are in `docs/sales/video/clips/`, recorded with `sh scripts/demo/record/take-episode.sh 1` (as the owner's account: the demo's Bikash is the night auditor and can't do walk-ins). The Fonepay QR itself isn't shown: it needs real Fonepay merchant credentials, so the payments scene shows the day's payments by method instead. The Gemini prompts are in `docs/sales/video/ep1/gemini-prompts.md`, and `npx tsx scripts/demo/video/episode.ts 1 build` makes the cut.

**Done so far: Episode 2.** Its six StayFlo clips (`ep2-01-event` … `ep2-06-quotation`) are in `docs/sales/video/clips/`, recorded with `sh scripts/demo/record/take-episode.sh 2` (as the owner's account) on the seed's travel-agency training: two days in Everest Hall nine and ten days after the seed, its block of 20 rooms with 16 picked up, linked to the event. The scenes create the pasni enquiry and release the block's unused rooms live. The Gemini prompts and the narrator's ElevenLabs lines are in `docs/sales/video/ep2/gemini-prompts.md`, and `npx tsx scripts/demo/video/episode.ts 2 build` makes the cut.

**Done so far: Episode 3.** The clips are in `docs/sales/video/clips/`, recorded in the English interface and dark mode at 2880×1800 (the phone clip at 1170×2532), so a vertical crop stays sharp:

| Clip | Episode 3 row | What it shows |
|---|---|---|
| `ep3-01-loose-ends.mp4` | 36–46 s | The night audit page: the no-show, Rohan Mehta still in 308, the café's unpaid bill |
| `ep3-02-check-out.mp4` | 46–51 s | Bikash takes Rohan's NPR 10,930 in cash and checks him out |
| `ep3-03-acknowledge.mp4` | 46–51 s | The no-show and the café bill acknowledged; Start unlocks |
| `ep3-04-run.mp4` | 51–61 s | The audit runs: no-shows, 34 nights charged, the journal, occupancy 85 %, closing the day |
| `ep3-05-reports.mp4` | 61–68 s | The owner's occupancy report (34 of 40 sold), then payments by method |
| `ep3-06-phone.mp4` | 68–72 s | The occupancy report on a phone |

To record them again (after a screen changes): `npm run build-local`, then `sh scripts/demo/record/take-episode.sh 3` (the episode number). It seeds a fresh demo hotel in its own database (never the dev one) with the open day set to yesterday, as at a real 2 a.m. audit, so record on the day you seed. The demo staff (Prakash Thapa, Bikash, Maya, Sita) exist in Clerk's development instance (`scripts/demo/clerk.ts`).

**Making the episode** (`scripts/demo/video/episode.ts`, using fal.ai with `FAL_KEY` in `.env.local`): character and set sheets, then one still per AI shot with the sheets as references, then each still animated (Kling), then the cut: the AI shots with every line as a Nepali caption, the StayFlo clips zoomed into a 1080×1350 window under their caption, and the end card. It reads the prompts, lines and captions from this doc. There are no voices yet; music and voices can be laid on top in the editing app. `preview` builds the cut with grey placeholders and needs no key.

**Framing for vertical video:** StayFlo's staff screens are wide. Each clip is recorded on a large screen, then cropped and zoomed onto the part that matters, as the captions in each table describe. The housekeeping attendant's view and the report "on a phone" are recorded at phone size and shown inside a simple phone frame.

---

## 10. Publishing and sending

**Where to post:** Facebook (Reels and page), TikTok, YouTube Shorts and Instagram Reels. Then send each episode directly to hotel owners on WhatsApp or Viber.

**Schedule:** the trailer first, then one episode a week, in this order: 3, 1, 2, 4, 5, 6. Lead with the strongest story.

**Caption template** (adapt per episode):

```
रातको २ बजे पनि हिसाब मिलेन? 😩
थापा सरको होटल — एपिसोड ३: "रातको २ बजेको रिपोर्ट"

StayFlo — होटल चलाउनुस्, टेन्सन होइन।
आफ्नै होटलमा ३० मिनेटको डेमो: 9766540865

#होटल #नेपाल #HotelNepal #HotelBusiness #StayFlo #थापासरकोहोटल
```

**WhatsApp / Viber message** to a hotel owner:

```
नमस्ते [नाम] जी,
होटल चलाउँदा हुने साना-ठूला गल्तीबारे एउटा छोटो भिडियो बनाएका छौँ — ९० सेकेन्डको मात्र।
हेर्नुहोस् त, तपाईंको होटलमा पनि यस्तै हुन्छ कि? 😄
[link]
मन परे, तपाईंकै होटलमा ३० मिनेटमा देखाउन सक्छु।
— Yeshu, StayFlo
```

*(Hello [name] ji, we've made a short video about the small and big mistakes that happen running a hotel, just 90 seconds. Have a look: does this happen at your hotel too? 😄 If you like it, I can show you at your own hotel in 30 minutes.)*

**Keep track:** which episode each hotel was sent, who replied, and who booked a demo. Watch which episode gets the most demo calls, and make more like it.

---

## 11. The English version (later)

Use the same AI shots; no new video generation is needed. Then:
- record the English lines given in brackets in each script, with the same casting;
- reuse the StayFlo screens: they are already in English;
- swap the captions.

English catchphrases:
- "Sir… there's a small problem." / "*Small?!*"
- "The tea's still hot."
- "StayFlo: run the hotel, not the tension."

---

## 12. Checklist per episode

- [ ] Character reference images ready (once, for the whole series)
- [ ] AI shots generated, using the style block and character reference
- [ ] Shots checked: no text, no logos, characters look the same
- [ ] Voices recorded, with the same person for each character
- [ ] StayFlo clips recorded (app in English)
- [ ] Edited: hook text, Nepali captions on every line, music, sound effects, end card
- [ ] Watched once on a phone with the sound off (does it still make sense?) and once with sound
- [ ] Shown to one hotel person before posting
- [ ] Posted, and sent to the hotel list
