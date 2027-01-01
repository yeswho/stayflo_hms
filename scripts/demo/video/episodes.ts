// What each episode's cut needs beyond docs/sales/video-series.md, which holds its shots, lines and captions:
// who is in each AI shot, the part of each generated clip to use, and the StayFlo screens with Bikash's own
// words for what he's doing in them (the subtitles, and the script of his voice-over).

export type Cast = 'thapa' | 'bikash' | 'maya';
type Note = { at: number; text: string };
/** One recorded StayFlo clip: played from `skip` seconds at `speed`, each note from `at` seconds of the clip. */
export type ScreenPart = { kind: 'screen'; caption: string; clip: string; skip: number; speed: number; notes: Note[]; phone?: boolean };
type ShotExtras = { cast: Cast[]; set?: boolean; sepia?: boolean; endPrompt?: string };

export type Episode = {
  /** The AI shots the doc lists (a check that the doc was read right). */
  shots: number;
  extras: Record<string, ShotExtras>;
  /** The part of each generated clip to use, in seconds, read from its loudness: the whole line, not the doc's slot. */
  cuts: Record<string, [number, number]>;
  /** The StayFlo screens, given the doc's Nepali captions for them in order. */
  screens: (captions: string[]) => ScreenPart[];
};

const screen = (caption: string | undefined, clip: string, skip: number, speed: number, notes: Note[], phone?: boolean): ScreenPart =>
  ({ kind: 'screen', caption: caption ?? '', clip, skip, speed, notes, phone });

export const EPISODES: Record<number, Episode> = {
  1: {
    shots: 11,
    extras: {
      '1.1': { cast: ['bikash'], set: true },
      '1.2': { cast: ['bikash', 'thapa'], set: true },
      '1.3': { cast: [] },
      '1.4': { cast: ['bikash'], set: true },
      '1.5': { cast: ['bikash'], set: true },
      '1.6': { cast: ['maya'] },
      '1.7': { cast: ['thapa'], set: true },
      '1.8': { cast: [], set: true },
      '1.8b': { cast: ['bikash'], set: true },
      '1.9': { cast: ['bikash'], set: true },
      '1.10': { cast: ['thapa'] },
    },
    cuts: {},
    screens: c => [
      screen(c[0], 'ep1-01-tape-chart', 0, 1, [
        { at: 0, text: 'बेकर दम्पतीको अनलाइन बुकिङ — २०४ मा आफैं बसिसकेको।' },
        { at: 2.4, text: 'कहाँबाट आयो? Booking.com बाट — मैले केही सार्नु परेन।' },
        { at: 6.4, text: 'OTA मात्र छान्दा — सबै अनलाइन बुकिङ एकैछिनमा।' },
      ]),
      screen(c[1], 'ep1-02-walk-in', 0, 1.4, [
        { at: 0, text: 'वाक-इन पाहुना आइन् — Deluxe कोठा, एक रात।' },
        { at: 6.5, text: 'हेर्नुस् — २०४ त बुक भइसकेको, दिनै मिल्दैन।' },
        { at: 10.5, text: 'फोहोर कोठा पनि मिल्दैन — सफा २१५ मा चेक-इन।' },
      ]),
      screen(c[2], 'ep1-03-folio', 0, 1.1, [
        { at: 0, text: 'कोठा ३११ — सारा मिचेलको फोलियो।' },
        { at: 3, text: 'भान्छाको डिनर आफैं बिलमा आइपुग्यो।' },
        { at: 5.2, text: 'लुगा धुने पनि।' },
        { at: 7.2, text: 'हरेकमा सेवा शुल्क र VAT — आफैं हिसाब।' },
      ]),
      screen(c[3], 'ep1-04-invoice', 0, 1.7, [
        { at: 0, text: 'अब कम्पनीको नाममा इनभ्वाइस।' },
        { at: 7, text: 'PAN मा एउटा अंक छुट्यो…' },
        { at: 10.2, text: 'StayFlo ले रोकिहाल्यो — PAN नौ अंकको हुनुपर्छ।' },
        { at: 14.4, text: 'ठीक गरें — इनभ्वाइस नम्बर ५, कुनै नम्बर छुटेन।' },
      ]),
      screen(c[4], 'ep1-05-payments', 0, 0.8, [
        { at: 0, text: 'आजका सबै भुक्तानी — नगद, कार्ड, बैंक, Fonepay — एकै ठाउँमा।' },
        { at: 3, text: 'जम्मा रु. ४३,९०२ — दराज मिलाउन एकछिन।' },
      ]),
      screen(c[5], 'ep1-06-dirty-room', 0, 1.3, [
        { at: 0, text: 'अर्को पाहुना — Standard कोठा।' },
        { at: 6, text: '१०८ अझै Dirty — सफा नभई कसैलाई दिइँदैन।' },
      ]),
    ],
  },
  2: {
    shots: 11,
    extras: {
      '2.1': { cast: [] },
      '2.2': { cast: ['bikash'], set: true, sepia: true },
      '2.3': { cast: ['bikash', 'thapa'] },
      '2.4': { cast: [] },
      '2.5': { cast: ['bikash'], set: true },
      '2.6': { cast: ['bikash', 'thapa'], set: true },
      '2.7': { cast: ['thapa'] },
      '2.8': { cast: [], set: true },
      '2.8b': { cast: ['bikash'], set: true },
      '2.9': { cast: [] },
      '2.10': { cast: ['thapa'] },
    },
    cuts: {},
    screens: c => [
      screen(c[0], 'ep2-01-event', 0, 1, [
        { at: 0, text: 'रमेशजीको ट्रेनिङ — Everest Hall मा, शुक्रबार र शनिबार दुवै दिन।' },
        { at: 5, text: 'खोलेर हेरौँ — दुई दिन, छुट्टाछुट्टै।' },
        { at: 8.5, text: 'हरेक दिन चालीस जना, Classroom बसाइ।' },
      ]),
      screen(c[1], 'ep2-02-clash', 0, 1.7, [
        { at: 0, text: 'अब श्रेष्ठ परिवारको पास्नी — त्यही शनिबार, त्यही हल।' },
        { at: 15.5, text: 'StayFlo ले देखाइहाल्यो — त्यो दिन हलमा ट्रेनिङ छ।' },
        { at: 20, text: 'Confirm गर्न खोजें — मिल्दैन! अर्को दिन वा अर्को हल।' },
      ]),
      screen(c[2], 'ep2-03-meals', 0, 0.8, [
        { at: 0, text: 'भान्छाको लागि कार्यक्रमको पाना — मिति BS र AD दुवैमा।' },
        { at: 4.5, text: 'पन्ध्र शाकाहारी, पच्चीस कुखुरा — भान्छेलाई कुनै अन्योल छैन।' },
      ]),
      screen(c[3], 'ep2-04-group', 0, 1.2, [
        { at: 0, text: 'एजेन्सीको बीस कोठा होल्ड — सोह्र मात्र प्रयोग भयो।' },
        { at: 6.5, text: 'बाँकी कोठा कट-अफमा आफैं छुट्छ — म अहिल्यै छोडिदिन्छु।' },
        { at: 11, text: 'आठ रुम-नाइट फेरि बिक्रीमा — अब कसैलाई "फुल छ" भन्नु परेन।' },
      ]),
      screen(c[4], 'ep2-05-estimate', 0, 1, [
        { at: 0, text: 'हल, खाना, चिया, प्रोजेक्टर — सबै एउटै अनुमानमा।' },
        { at: 6.3, text: 'अनि कोठाको समूह पनि यही कार्यक्रमसँग जोडिएको।' },
      ]),
      screen(c[5], 'ep2-06-quotation', 0, 1, [
        { at: 0, text: 'एजेन्सीलाई कोटेसन — PAN सहित, मिति BS र AD मा।' },
        { at: 5, text: 'जम्मा रकम एकै नजरमा — एक क्लिकमा PDF।' },
      ]),
    ],
  },
  3: {
    shots: 11,
    extras: {
      '3.1': { cast: ['bikash'], set: true },
      '3.2': { cast: ['bikash'] },
      '3.3': { cast: ['bikash'], set: true },
      '3.4': { cast: ['bikash'], set: true },
      '3.5': { cast: ['thapa'], sepia: true },
      '3.6': { cast: ['thapa', 'bikash'], set: true, sepia: true },
      '3.7': { cast: ['thapa'] },
      '3.8': { cast: [], set: true, endPrompt: 'The same front desk at midnight, now calm and perfectly tidy: no paper piles, a laptop open on the desk, the brass bell, a small plant, warm lamp light. No people.' },
      '3.8b': { cast: ['bikash'], set: true },
      '3.9': { cast: ['bikash'] },
      '3.10': { cast: ['thapa'] },
    },
    cuts: {
      '3.1': [0.3, 8.2],
      '3.2': [0.8, 6.3],
      '3.3': [1.6, 8.3],
      '3.4': [2.2, 9.0],
      '3.5': [1.5, 7.3],
      '3.6': [1.5, 8.0],
      '3.7': [0, 8.3],
      '3.8': [0.4, 6.6],
      '3.8b': [0.8, 10.0],
      '3.9': [0.8, 9.6],
      '3.10': [0.5, 9.6],
    },
    screens: c => [
      screen(c[0], 'ep3-01-loose-ends', 0, 1, [
        { at: 0, text: 'अब म StayFlo मा Night audit खोल्छु।' },
        { at: 2.2, text: 'आज मिलाउन बाँकी तीनवटा कुरा यसले आफैं देखाइदिन्छ।' },
        { at: 4.6, text: 'नआएका पाहुना, रोहनजीको चेक-आउट, अनि क्याफेको बिल।' },
      ]),
      screen(c[1], 'ep3-02-check-out', 1.5, 2, [
        { at: 1.5, text: 'पहिले रोहनजीको बुकिङ।' },
        { at: 4, text: 'फोलियोमा पूरै बिल छ — रु. १०,९३०।' },
        { at: 9.6, text: 'Take payment, Cash, Record payment।' },
        { at: 16, text: 'बाँकी शून्य।' },
        { at: 19.4, text: 'अनि Check out — ३०८ खाली!' },
      ]),
      screen(c[1], 'ep3-03-acknowledge', 0, 1.2, [
        { at: 0, text: 'राजेशजी आउनुभएन — Acknowledge।' },
        { at: 3.8, text: 'क्याफेको बिल भोलि — Acknowledge।' },
        { at: 5.8, text: 'सबै मिल्यो!' },
      ]),
      screen(c[2], 'ep3-04-run', 0, 1, [
        { at: 0, text: 'अब Start night audit।' },
        { at: 2.6, text: 'बाँकी सबै StayFlo आफैं गर्छ — no-show, कोठाको शुल्क, खाता, तथ्याङ्क…' },
        { at: 7, text: '…अनि दिन बन्द। मैले एउटा कोठा पनि गन्नु परेन!' },
      ]),
      screen(c[3], 'ep3-05-reports', 0, 1.5, [
        { at: 0, text: 'बिहान थापा सरले Reports खोल्नुहुन्छ — हिजो ४० मा ३४ कोठा, ८५ प्रतिशत।' },
        { at: 8.8, text: 'भुक्तानी पनि मिलेको — नगद, कार्ड, बैंक, जम्मा रु. ५४,८३२।' },
      ]),
      screen(c[4], 'ep3-06-phone', 0, 1.5, [
        { at: 0, text: 'सरले फोनमै हेर्नुहुन्छ — होटल नआईकन!' },
      ], true),
    ],
  },
};
