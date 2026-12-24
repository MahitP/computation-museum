/**
 * Writes the museum's music: four quiet pieces for a soft piano over a pad, composed
 * and synthesised here, so there is nobody else's recording in the building.
 *
 *   node scripts/compose-music.mjs        (needs ffmpeg)
 *
 * Each piece is a chord progression and a seed. The melody is a slow walk over the
 * notes the chord and the pentatonic scale agree on, written as one phrase that comes
 * back varied, with rests in it. The output is loudness-matched to -20 LUFS with a
 * plain gain and encoded twice; each MANIFEST line is what src/audio/manifest.js records.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const RATE = 48000;
const OUT = 'public/audio';

/** `chords` are semitones from `root`, bass first; one chord lasts a bar of `beats`. */
const PIECES = [
  { id: 'morning-hall', title: 'Morning Hall', seed: 11, root: 38, bpm: 58, beats: 4, bars: 24, chords: [[0, 7, 16, 21, 26], [-3, 4, 12, 19, 24], [-7, 5, 9, 16, 24], [-5, 7, 14, 17, 24]] },
  { id: 'long-gallery', title: 'Long Gallery', seed: 29, root: 41, bpm: 52, beats: 4, bars: 20, chords: [[0, 7, 16, 19, 23], [-1, 6, 14, 18, 23], [-8, 4, 11, 19, 23], [-5, 7, 14, 16, 23]] },
  { id: 'after-closing', title: 'After Closing', seed: 47, root: 39, bpm: 55, beats: 4, bars: 24, chords: [[-3, 4, 12, 19, 23], [-7, 5, 12, 16, 21], [0, 7, 16, 19, 26], [-5, 2, 14, 19, 24]] },
  { id: 'first-drafts', title: 'First Drafts', seed: 5, root: 43, bpm: 76, beats: 3, bars: 36, chords: [[0, 7, 16, 19, 24], [-1, 7, 14, 19, 26], [-3, 4, 12, 19, 24], [-7, 5, 12, 16, 21]] },
];
const PENTATONIC = [0, 2, 4, 7, 9];
/** One phrase's shape over four bars, in beats: when each melody note falls. */
const RHYTHMS = [[0, 1.5, 3, 6, 7.5], [0, 2, 3, 4.5, 9], [1, 2.5, 4, 8], [0, 3, 4, 5.5, 10]];

const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const hz = (note) => 440 * 2 ** ((note - 69) / 12);

function compose({ seed, root, bpm, beats, bars, chords }) {
  const rand = random(seed);
  const beat = 60 / bpm;
  const seconds = bars * beats * beat + 9; // the last chord rings out
  const n = Math.ceil(seconds * RATE);
  const dry = [new Float32Array(n), new Float32Array(n)];

  // A struck string: each partial decays faster than the one below it.
  const strike = (at, note, loud, ring = 4.5) => {
    const start = Math.floor((at + (rand() - 0.5) * 0.018) * RATE);
    if (start < 0) return;
    const f = hz(note);
    const pan = Math.min(0.8, Math.max(0.2, 0.5 + (note - 64) / 60));
    [1, 0.32, 0.1, 0.035].forEach((amp, i) => {
      const w = (2 * Math.PI * f * (i + 1) * (1 + 0.0004 * i * i)) / RATE;
      const tau = (ring * Math.min(1.3, 262 / f + 0.35)) / (1 + i * 0.9) / 2.2;
      const length = Math.min(n - start, Math.floor(tau * 7 * RATE));
      for (let j = 0; j < length; j += 1) {
        const t = j / RATE;
        const v = Math.sin(w * j) * Math.exp(-t / tau) * (1 - Math.exp(-t / 0.012)) * loud * amp;
        dry[0][start + j] += v * Math.sqrt(1 - pan);
        dry[1][start + j] += v * Math.sqrt(pan);
      }
    });
  };
  // Breath under it: two sines a hair apart, swelling in and out over the bar.
  const breathe = (at, hold, note, loud) => {
    const start = Math.floor(at * RATE);
    const length = Math.min(n - start, Math.floor((hold + 3) * RATE));
    [-0.0011, 0.0011].forEach((detune, side) => {
      const w = (2 * Math.PI * hz(note) * (1 + detune)) / RATE;
      for (let j = 0; j < length; j += 1) {
        const t = j / RATE;
        const env = Math.min(1, t / 2.4) * Math.min(1, (hold + 3 - t) / 3);
        dry[side][start + j] += Math.sin(w * j) * env * env * loud;
      }
    });
  };

  const phrase = (shape, from) => {
    let step = from;
    return shape.map((at) => { step += Math.round((rand() - 0.5) * 4); step = Math.min(12, Math.max(4, step)); return { at, step }; });
  };
  const themes = [phrase(RHYTHMS[seed % 4], 8), phrase(RHYTHMS[(seed + 1) % 4], 9)];
  // A, A, B, A: it has to be recognised to be restful.
  const form = [0, 0, 1, 0];

  for (let bar = 0; bar < bars; bar += 1) {
    const at = bar * beats * beat;
    const chord = chords[bar % chords.length];
    const edge = Math.min(1, (bar + 2) / 5, (bars - bar + 1) / 5);
    strike(at, root + chord[0], 0.42 * edge, 7);
    chord.slice(1).forEach((tone, i) => {
      strike(at + beat * (beats === 3 ? [1, 2, 2.5, 1.5][i] : [0.5, 1, 2, 3][i]), root + tone, (0.2 + rand() * 0.05) * edge);
      if (i < 3) breathe(at, beats * beat, root + tone + (i ? 0 : 12), 0.05 * edge);
    });
    if (bar % 4 === 0 && bar >= 4 && bar < bars - 2) {
      for (const { at: when, step } of themes[form[(bar / 4 - 1) % 4]]) {
        const under = chords[(bar + Math.floor(when / beats)) % chords.length].map((t) => ((t % 12) + 12) % 12);
        let note = root + 12 + 12 * Math.floor(step / 5) + PENTATONIC[step % 5];
        // On the first note of a bar land on the chord, and never sit a semitone from it.
        const fits = () => {
          const tone = (((note - root) % 12) + 12) % 12;
          return under.includes(tone) || (when % beats !== 0 && !under.some((u) => [1, 11].includes(Math.abs(u - tone))));
        };
        while (!fits()) note -= 1;
        if (rand() > 0.12) strike(at + when * beat, note, 0.3 + rand() * 0.07, 5.5);
      }
    }
  }
  return reverb(dry, n);
}

/** A stone room: eight damped delay lines feeding each other through a Householder mix. */
function reverb([left, right], n) {
  const lengths = [1637, 1931, 2203, 2543, 2879, 3253, 3607, 4001];
  const lines = lengths.map((l) => new Float32Array(l));
  const damp = new Float32Array(8);
  const wet = [new Float32Array(n), new Float32Array(n)];
  const seconds = 3.4;
  const gain = lengths.map((l) => 10 ** ((-3 * l) / RATE / seconds));
  const out = new Float32Array(8);
  for (let i = 0; i < n; i += 1) {
    let sum = 0;
    for (let k = 0; k < 8; k += 1) {
      const read = lines[k][i % lengths[k]];
      damp[k] += (read - damp[k]) * 0.42;
      out[k] = damp[k] * gain[k];
      sum += out[k];
    }
    for (let k = 0; k < 8; k += 1) lines[k][i % lengths[k]] = out[k] - sum / 4 + (k % 2 ? right[i] : left[i]) * 0.35;
    wet[0][i] = left[i] * 0.8 + (out[0] + out[2] + out[4] + out[6]) * 0.42;
    wet[1][i] = right[i] * 0.8 + (out[1] + out[3] + out[5] + out[7]) * 0.42;
  }
  const tail = 4 * RATE;
  for (let i = n - tail; i < n; i += 1) { const g = (n - i) / tail; wet[0][i] *= g; wet[1][i] *= g; }
  return wet;
}

const ffmpeg = (...args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const loudness = (file) => {
  const log = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'loudnorm=print_format=json', '-f', 'null', '-']).stderr.toString();
  return JSON.parse(log.slice(log.lastIndexOf('{'), log.lastIndexOf('}') + 1));
};

const only = process.argv[2];
const work = mkdtempSync(join(tmpdir(), 'music-'));
try {
  for (const piece of PIECES.filter(({ id }) => !only || id === only)) {
    const [l, r] = compose(piece);
    const interleaved = new Float32Array(l.length * 2);
    for (let i = 0; i < l.length; i += 1) { interleaved[i * 2] = l[i] * 0.4; interleaved[i * 2 + 1] = r[i] * 0.4; }
    const raw = join(work, `${piece.id}.f32`);
    writeFileSync(raw, Buffer.from(interleaved.buffer));
    const wav = join(work, `${piece.id}.wav`);
    ffmpeg('-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', raw, '-c:a', 'pcm_f32le', wav);
    const gain = -20 - Number(loudness(wav).input_i);
    for (const [ext, codec] of [['ogg', ['-c:a', 'libopus', '-b:a', '80k']], ['m4a', ['-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart']]]) {
      const file = join(OUT, `${piece.id}.${ext}`);
      ffmpeg('-i', wav, '-af', `volume=${gain}dB`, '-metadata', `title=${piece.title}`, '-metadata', 'album=The Computation Museum', ...codec, file);
      const { input_i: lufs, input_tp: peak, input_lra: range } = loudness(file);
      const seconds = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim();
      console.log(`MANIFEST ${piece.id} ${ext} lufs=${lufs} peak=${peak} range=${range} bytes=${statSync(file).size} seconds=${seconds}`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
