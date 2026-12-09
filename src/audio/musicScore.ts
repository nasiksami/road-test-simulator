/* The notes of the menu music (R4), apart from the playing of them so they can be checked in Node. Written for this
   game: a four-chord loop in A minor at 80 beats a minute, a soft chord per bar and a sparse line over it that
   changes each time round. Notes are MIDI numbers (60 = middle C). No randomness: bar n is always the same. */

export const MUSIC_BEAT_SECONDS = 0.75;
export const MUSIC_BAR_SECONDS = MUSIC_BEAT_SECONDS * 4;

export interface MusicNote { midi: number; /** Seconds from the start of the bar. */ at: number; level: number }
export interface MusicBar { pad: number[]; notes: MusicNote[] }

// Am9, Fmaj7, Cmaj7, G6: each as a low root and three notes above it.
const CHORDS: number[][] = [
  [45, 60, 64, 71],
  [41, 57, 60, 64],
  [48, 59, 64, 67],
  [43, 59, 62, 64],
];
// The line: for each chord, places in the bar (in half beats) and steps of the A minor pentatonic to play there.
const SCALE = [69, 72, 74, 76, 79, 81, 84];
const LINES: Array<Array<[halfBeat: number, step: number]>> = [
  [[0, 2], [3, 4], [6, 3]],
  [[1, 1], [4, 3], [7, 2]],
  [[0, 4], [2, 3], [5, 5], [7, 4]],
  [[1, 2], [4, 1]],
  [[0, 3], [3, 5], [5, 4], [6, 2]],
  [[2, 0], [5, 2]],
  [[0, 5], [3, 4], [4, 3], [7, 1]],
  [],
];

/** Bar `n` of the piece (it loops every 32 bars: the four chords, eight times, with the eight lines turning under
    them so a line never lands on the same chord twice running). */
export function musicBar(n: number): MusicBar {
  const chord = CHORDS[n % CHORDS.length]!;
  const line = LINES[(n + Math.floor(n / CHORDS.length) * 3) % LINES.length]!;
  // The first time round is the chords alone.
  const notes = n < CHORDS.length ? [] : line.map(([halfBeat, step]): MusicNote => ({
    midi: SCALE[step]!, at: (halfBeat * MUSIC_BEAT_SECONDS) / 2, level: halfBeat % 2 === 0 ? 1 : 0.7,
  }));
  return { pad: chord, notes };
}
