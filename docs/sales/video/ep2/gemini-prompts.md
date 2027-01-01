# Episode 2 · "दुई दिन कि २ गते?": prompts for Gemini

The StayFlo half is recorded, and `ep2-preview.mp4` (in this folder) shows the whole episode with grey cards where the cartoon scenes go.
Use the same Gemini chat as Episode 1, so Mr. Thapa, Bikash and the chef look and sound the same.
Save each clip as `docs/sales/video/ep2/shots/2.N.mp4` (for example `2.8b.mp4`) and tell Claude.

---

## Message 1 · the new characters

```
Same blocky avatar look as Bikash, Mr. Thapa and the chef. New characters for Episode 2:

THE TRAVEL AGENT (Ramesh ji): man, 40s. Neat side parting, small moustache, waistcoat over a shirt, phone always at his ear, a stack of papers and a calculator. Talks fast, friendly but pushy.

THE TRAINER: man, 30s, in a blazer, with a laser pointer and a projector on a trolley. Polite, a little confused.

THE TRAINEES: about a dozen men and women, 20s–40s, with name badges on lanyards and laptops under their arms. One young woman in glasses does the talking.

THE PASNI FAMILY: a baby in a tiny topi and red outfit on a decorated chair with a brass plate of rice; a smiling grandmother with a spoon; parents and relatives in festive clothes; marigold garlands everywhere.

Rules for every scene: vertical 9:16, 8 seconds, no readable text on screen, keep every character looking the same.
```

---

## The scenes

**2.1 · The pasni**
```
Morning, the hotel's hall. The trainer wheels in his projector, the trainees behind him with laptops. They stop dead: the hall is decorated with marigolds for a baby's rice-feeding ceremony. The baby in the decorated chair and the whole family turn and stare. The baby stares at the projector.
Trainer (confused, polite): "माफ गर्नुस्… यहाँ तालिम हो नि, होइन?"
```

**2.2 · A week earlier** (Claude turns it sepia, as a flashback)
```
The front desk. Bikash on the desk phone, receiver squeezed against his shoulder, nodding fast and writing in the thick register.
Travel agent (on the phone, fast, heard through the receiver): "चालीस जना, बीस कोठा होल्ड, अनि हल — दुई दिनको लागि।"
Bikash (confident): "हजुर, दुई… गते!"
```

**2.3 · A small problem**
```
The hall. The grandmother offers the trainer a spoonful of rice; he holds his laser pointer awkwardly. Bikash peeks round the door, scratches his head and turns to Mr. Thapa, who arrives holding his tea cup. Mr. Thapa's eyebrows shoot up. Comic "dun-dun".
Bikash (guilty mumble): "सर… एउटा सानो समस्या भयो।"
Mr. Thapa (high, outraged): "सानो?! हलमा पास्नी छ!"
```

**2.4 · Mutton for everyone**
```
The steamy hotel kitchen. The chef proudly lifts the lid off a huge pot of mutton curry. At the serving window the trainee in glasses holds up her plate and shakes her head; behind her a long line of trainees all raise their hands. The chef's moustache droops.
Trainee: "हामी पन्ध्र जना शाकाहारी हौँ नि!"
Chef (booming, dramatic): "कसैले भनेकै थिएन!"
```

**2.5 · "Full"**
```
Night at the front desk. A tired traveller with a suitcase asks for a room; Bikash shakes his head sadly. The camera pans up the corridor behind him: four doors with yellow sticky notes, the rooms dark and empty.
Bikash: "माफ गर्नुस्, होटल फुल छ।"
```

**2.6 · Where's the bill?**
```
The travel agent bursts in at the desk with papers and a calculator. Mr. Thapa holds up the register, Bikash a crumpled kitchen slip, the chef (popping in) his ladle: everyone talks at once.
Travel agent: "कति कोठा, कति खाना, कति हल… बिल खोई?"
```

**2.7 · Cold tea**
```
Mr. Thapa sits alone on the hall steps, marigold petals in his hair. He sips his tea: no steam. Big tired sigh.
Mr. Thapa (tired, slow): "चिया पनि सेलायो।"
```

**2.8 · The switch**
```
The messy front desk breaks into chunky blocks that spin and click back together as a calm, tidy desk: a glowing laptop, the brass bell, a small plant, warm light. No people, no dialogue. Whoosh, block clicks, then a bright "power-up" chime.
```

**2.8b · Everything in one place**
```
Evening at the tidy desk, laptop open. Bikash, relaxed, talks to the camera like a friend: he holds up two fingers and laughs at himself, then taps the laptop proudly.
Bikash: "पहिले 'दुई दिन' लेख्दा '२ गते' भयो! अब मिति, हल, खाना, कोठा — सबै StayFlo मा, एकै ठाउँ।"
```

**2.9 · Day two**
```
The hall in neat classroom rows. The trainer presents and the trainees applaud. Through the open door, in the garden, the pasni family celebrates happily under the marigolds, and the baby waves.
Trainer (pleased): "दोस्रो दिन पनि ठ्याक्कै समयमा!"
```

**2.10 · Hot tea**
```
Close-up: Mr. Thapa lifts his steaming tea cup, takes a slow sip, closes his eyes and smiles under his moustache. Soft birdsong.
Mr. Thapa (warm, content): "चिया तातै छ।"
```

---

## Voice-over for the StayFlo part (ElevenLabs)

The subtitles under the StayFlo screens are Bikash's own words. Paste this in the Claude chat that has ElevenLabs, and save the six files in `docs/sales/video/ep2/voice/`. Claude trims them and times the subtitles to them.

```
Use ElevenLabs to make six Nepali voice files with the same voice as Episode 1's (a warm, friendly young Nepali man, natural and conversational). Same voice and settings for every file. Say "Everest Hall", "Classroom", "StayFlo", "Confirm", "BS", "AD", "PAN" and "PDF" as English words. Speak exactly the text, no music, no long pauses at the start or end.

screen1.mp3: रमेशजीको ट्रेनिङ — Everest Hall मा, शुक्रबार र शनिबार दुवै दिन। खोलेर हेरौँ — दुई दिन, छुट्टाछुट्टै। हरेक दिन चालीस जना, Classroom बसाइ।
screen2.mp3: अब श्रेष्ठ परिवारको पास्नी — त्यही शनिबार, त्यही हल। StayFlo ले देखाइहाल्यो — त्यो दिन हलमा ट्रेनिङ छ। Confirm गर्न खोजें — मिल्दैन! अर्को दिन वा अर्को हल।
screen3.mp3: भान्छाको लागि कार्यक्रमको पाना — मिति BS र AD दुवैमा। पन्ध्र शाकाहारी, पच्चीस कुखुरा — भान्छेलाई कुनै अन्योल छैन।
screen4.mp3: एजेन्सीको बीस कोठा होल्ड — सोह्र मात्र प्रयोग भयो। बाँकी कोठा कट-अफमा आफैं छुट्छ — म अहिल्यै छोडिदिन्छु। आठ रुम-नाइट फेरि बिक्रीमा — अब कसैलाई "फुल छ" भन्नु परेन।
screen5.mp3: हल, खाना, चिया, प्रोजेक्टर — सबै एउटै अनुमानमा। अनि कोठाको समूह पनि यही कार्यक्रमसँग जोडिएको।
screen6.mp3: एजेन्सीलाई कोटेसन — PAN सहित, मिति BS र AD मा। जम्मा रकम एकै नजरमा — एक क्लिकमा PDF।
```
