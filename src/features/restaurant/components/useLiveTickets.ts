'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from '@/libs/I18nNavigation';

// What the kitchen display and the waiter screen share (Units 5.6, 5.7): refresh every few seconds, notice
// tickets that weren't there before, chime for them once sound is on (browsers need a tap first), and
// count them in the tab title until someone touches the screen.

/** Two short rising tones: audible over a kitchen or a dining room without being shrill. */
function chime(audio: AudioContext) {
  const at = audio.currentTime;
  for (const [offset, frequency] of [[0, 880], [0.18, 1320]] as const) {
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, at + offset);
    gain.gain.exponentialRampToValueAtTime(0.25, at + offset + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + offset + 0.25);
    tone.connect(gain).connect(audio.destination);
    tone.start(at + offset);
    tone.stop(at + offset + 0.3);
  }
}

export function useLiveTickets(ids: string[], options: { refreshMs: number }) {
  const router = useRouter();

  // Tickets that arrived since the page opened: kept until someone touches the screen
  const [known, setKnown] = useState(() => new Set(ids));
  const [fresh, setFresh] = useState<string[]>([]);
  const arrivals = ids.filter(id => !known.has(id));
  if (arrivals.length > 0) {
    setKnown(new Set([...known, ...arrivals]));
    setFresh([...fresh, ...arrivals]);
  }

  const audioRef = useRef<AudioContext | null>(null);
  const [sound, setSound] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const refresh = setInterval(() => router.refresh(), options.refreshMs);
    const clock = setInterval(() => setTick(Date.now()), 10_000);
    return () => {
      clearInterval(refresh);
      clearInterval(clock);
    };
  }, [router, options.refreshMs]);

  useEffect(() => {
    if (fresh.length > 0 && sound && audioRef.current) {
      chime(audioRef.current);
    }
  }, [fresh.length, sound]);

  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, '');
    document.title = fresh.length > 0 ? `(${fresh.length}) ${base}` : base;
  }, [fresh.length]);

  return {
    fresh,
    /** The tablet's clock, for elapsed times between refreshes (0 until the first tick). */
    tick,
    sound,
    acknowledge: () => {
      if (fresh.length > 0) {
        setFresh([]);
      }
    },
    toggleSound: () => {
      audioRef.current ??= new AudioContext();
      void audioRef.current.resume();
      setSound(!sound);
    },
  };
}
