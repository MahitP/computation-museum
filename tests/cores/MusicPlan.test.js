import { describe, it, expect } from 'vitest';
import {
  MAIN_ROTATION, ARCHIVE_PIECE, CHANNELS, GAP_SECONDS, FADE_SECONDS, PAUSE_AFTER_SILENT_SECONDS,
  nextInRotation, createMusicPlan, stopAll, stepMusicPlan,
} from '../../src/core/audio/MusicPlan.js';
import { GAIN_TAU } from '../../src/core/audio/Soundscape.js';

/**
 * The music plan is the part of the sound design that decides what plays when, and it
 * is the part nobody can check by listening to a test run. So every rule the owner
 * chose (the rotation order, the gaps, the 8 s arrival, the Archive's own piece, resume
 * on return) is asserted here as a sequence of commands over simulated time.
 */
const DT = 1 / 60;

/** Steps `plan` `steps` times with the same input, recording each command with the step it came on. */
function drive(plan, steps, input = {}) {
  let p = plan;
  let weights = null;
  const commands = [];
  for (let i = 0; i < steps; i += 1) {
    const r = stepMusicPlan(p, { dt: DT, ...input });
    p = r.plan;
    weights = r.weights;
    for (const c of r.commands) commands.push({ ...c, step: i });
  }
  return { plan: p, weights, commands };
}

/** A visitor who has been in the main bed long enough for the arrival fade to finish. */
function settledInMain() {
  const first = stepMusicPlan(createMusicPlan(), { dt: 0, want: 'main', audible: true });
  return drive(first.plan, Math.ceil(FADE_SECONDS.unlock / DT) + 1, { want: 'main', audible: true }).plan;
}

function deepFreeze(o) {
  if (o && typeof o === 'object') {
    for (const v of Object.values(o)) deepFreeze(v);
    Object.freeze(o);
  }
  return o;
}

const kinds = (commands) => commands.map((c) => `${c.type}:${c.channel}${c.track ? `:${c.track}` : ''}`);

describe('the owner\'s choices, as constants', () => {
  it('rotates Morning Hall, Long Gallery, After Closing in that order, and gives the Archive First Drafts', () => {
    expect(MAIN_ROTATION).toEqual(['morning-hall', 'long-gallery', 'after-closing']);
    expect(ARCHIVE_PIECE).toBe('first-drafts');
    expect(CHANNELS).toEqual(['main', 'archive']);
    expect(GAP_SECONDS).toEqual({ main: 6, archive: 4 });
    expect(FADE_SECONDS).toEqual({ unlock: 8, sector: 4 });
    for (const frozen of [MAIN_ROTATION, CHANNELS, GAP_SECONDS, FADE_SECONDS]) {
      expect(Object.isFrozen(frozen)).toBe(true);
    }
  });

  it('wraps the rotation, and starts it over from a piece it does not know', () => {
    expect(nextInRotation('morning-hall')).toBe('long-gallery');
    expect(nextInRotation('long-gallery')).toBe('after-closing');
    expect(nextInRotation('after-closing')).toBe('morning-hall');
    expect(nextInRotation('first-drafts')).toBe('morning-hall');
    expect(nextInRotation(undefined)).toBe('morning-hall');
  });

  it('pauses a silent channel only once every gain change that ends in silence has reached -60 dB', () => {
    // Pausing an element while its gain is still audible is a click. -60 dB is
    // e^(-t/tau) = 0.001, so t = tau * ln(1000).
    for (const kind of ['mute', 'channel', 'slider', 'suppress']) {
      expect(GAIN_TAU[kind] * Math.log(1000), kind).toBeLessThan(PAUSE_AFTER_SILENT_SECONDS);
    }
  });
});

describe('arrival', () => {
  it('is silent until something is audible', () => {
    // Muted at load: the plan follows the sector, but nothing is loaded or played.
    const quiet = drive(createMusicPlan(), 600, { want: 'main', audible: false });
    expect(quiet.commands).toEqual([]);
    // Audible but no sector resolved yet: still nothing to play.
    const nowhere = drive(createMusicPlan(), 60, { want: null, audible: true });
    expect(nowhere.commands).toEqual([]);
    expect(nowhere.weights).toEqual({ main: 0, archive: 0 });
  });

  it('loads Morning Hall and plays main on the very first audible step, even with no time elapsed', () => {
    // That step runs inside the visitor's gesture, which is where Safari needs play().
    const r = stepMusicPlan(createMusicPlan(), { dt: 0, want: 'main', audible: true });
    expect(kinds(r.commands)).toEqual(['load:main:morning-hall', 'play:main']);
    expect(r.weights).toEqual({ main: 0, archive: 0 });
    expect(r.plan.channels.main).toMatchObject({ loaded: 'morning-hall', playing: true });
  });

  it('fades the bed in over 8 s, equal-power, reaching exactly 1 after 480 steps', () => {
    const first = stepMusicPlan(createMusicPlan(), { dt: 0, want: 'main', audible: true });
    const half = drive(first.plan, 240, { want: 'main', audible: true });
    expect(half.weights.main).toBeCloseTo(Math.SQRT1_2, 6);
    const done = drive(half.plan, 240, { want: 'main', audible: true });
    expect(done.weights).toEqual({ main: 1, archive: 0 });
    expect(done.plan.intro).toBe(null);
    expect(done.commands).toEqual([]);
  });

  it('never plays the Archive piece for a visitor who has not been in the Archive', () => {
    const { commands } = drive(createMusicPlan(), 2000, { want: 'main', audible: true });
    expect(commands.some((c) => c.channel === 'archive')).toBe(false);
  });
});

describe('the Archive crossfade', () => {
  it('is equal-power throughout, so loudness holds through the doorway', () => {
    let p = settledInMain();
    let started = null;
    for (let i = 0; i < FADE_SECONDS.sector / DT; i += 1) {
      const r = stepMusicPlan(p, { dt: DT, want: 'archive', audible: true });
      if (i === 0) started = r;
      p = r.plan;
      const { main, archive } = r.weights;
      expect(main * main + archive * archive, `step ${i}`).toBeCloseTo(1, 9);
    }
    expect(kinds(started.commands)).toEqual(['load:archive:first-drafts', 'play:archive']);
  });

  it('lands on the Archive after 4 s', () => {
    const r = drive(settledInMain(), Math.round(FADE_SECONDS.sector / DT) + 1, { want: 'archive', audible: true });
    expect(r.weights).toEqual({ main: 0, archive: 1 });
    expect(r.plan.active).toBe('archive');
    expect(r.plan.fade).toBe(null);
  });

  it('reverses mid-fade without a jump in either weight', () => {
    // A visitor who steps into the doorway and straight back out. 1.5 s in, not 2:
    // at exactly half way the mirrored and unmirrored elapsed times coincide.
    const into = drive(settledInMain(), 90, { want: 'archive', audible: true });
    const back = stepMusicPlan(into.plan, { dt: DT, want: 'main', audible: true });
    expect(Math.abs(back.weights.main - into.weights.main)).toBeLessThan(0.02);
    expect(Math.abs(back.weights.archive - into.weights.archive)).toBeLessThan(0.02);
    expect(back.commands).toEqual([]);
    // And it finishes back where it started, in less time than a full fade.
    const home = drive(back.plan, 120, { want: 'main', audible: true });
    expect(home.weights).toEqual({ main: 1, archive: 0 });
  });

  it('pauses main 0.25 s after the fade completes, and resumes it on return without reloading', () => {
    const steps = Math.round((FADE_SECONDS.sector + 1) / DT);
    const away = drive(settledInMain(), steps, { want: 'archive', audible: true });
    const pauses = away.commands.filter((c) => c.type === 'pause');
    expect(pauses).toHaveLength(1);
    expect(pauses[0].channel).toBe('main');
    const pausedAt = (pauses[0].step + 1) * DT;
    expect(pausedAt).toBeGreaterThanOrEqual(FADE_SECONDS.sector + PAUSE_AFTER_SILENT_SECONDS - DT);
    expect(pausedAt).toBeLessThanOrEqual(FADE_SECONDS.sector + PAUSE_AFTER_SILENT_SECONDS + DT);
    expect(away.plan.channels.main).toMatchObject({ playing: false, loaded: 'morning-hall', track: 'morning-hall' });

    // Back in the atrium: a play with no load, so the element picks Morning Hall up where it
    // paused rather than starting it again.
    const back = stepMusicPlan(away.plan, { dt: DT, want: 'main', audible: true });
    expect(kinds(back.commands)).toEqual(['play:main']);
  });

  it('starts a sector change in the first 8 s from main\'s actual weight, not from 1', () => {
    // The arrival fade is an envelope over the mix, so a visitor who walks into the
    // Archive while the bed is still fading in hears it keep its level and cross over.
    const first = stepMusicPlan(createMusicPlan(), { dt: 0, want: 'main', audible: true });
    const early = drive(first.plan, 120, { want: 'main', audible: true });
    expect(early.weights.main).toBeLessThan(0.6);
    const turn = stepMusicPlan(early.plan, { dt: DT, want: 'archive', audible: true });
    expect(Math.abs(turn.weights.main - early.weights.main)).toBeLessThan(0.02);
    expect(turn.weights.archive).toBeLessThan(0.02);
    let { plan } = turn;
    let previousTotal = turn.weights.main ** 2 + turn.weights.archive ** 2;
    for (let i = 0; i < 600; i += 1) {
      const r = stepMusicPlan(plan, { dt: DT, want: 'archive', audible: true });
      plan = r.plan;
      const total = r.weights.main ** 2 + r.weights.archive ** 2;
      // Overall power only ever rises toward 1 while the arrival fade runs, never jumps.
      expect(total - previousTotal, `step ${i}`).toBeGreaterThan(-1e-9);
      expect(total - previousTotal, `step ${i}`).toBeLessThan(0.02);
      previousTotal = total;
    }
    expect(plan.active).toBe('archive');
    expect(previousTotal).toBeCloseTo(1, 9);
  });
});

describe('the rotation', () => {
  it('waits 6 s after a piece ends, then loads the next, and wraps after After Closing', () => {
    let p = settledInMain();
    const order = [];
    for (const expected of ['long-gallery', 'after-closing', 'morning-hall']) {
      const ended = stepMusicPlan(p, { dt: DT, want: 'main', audible: true, ended: { main: true } });
      expect(ended.commands).toEqual([]);
      const gap = drive(ended.plan, Math.floor((GAP_SECONDS.main - 0.1) / DT), { want: 'main', audible: true });
      expect(gap.commands, `${expected}: nothing during the gap`).toEqual([]);
      const after = drive(gap.plan, Math.ceil(0.2 / DT), { want: 'main', audible: true });
      expect(kinds(after.commands)).toEqual([`load:main:${expected}`, 'play:main']);
      order.push(after.commands[0].track);
      p = after.plan;
    }
    expect(order).toEqual(['long-gallery', 'after-closing', 'morning-hall']);
  });

  it('replays the Archive piece after a 4 s gap, with no reload', () => {
    const inArchive = drive(settledInMain(), 300, { want: 'archive', audible: true }).plan;
    const ended = stepMusicPlan(inArchive, { dt: DT, want: 'archive', audible: true, ended: { archive: true } });
    expect(ended.plan.channels.archive.track).toBe('first-drafts');
    const gap = drive(ended.plan, Math.floor((GAP_SECONDS.archive - 0.1) / DT), { want: 'archive', audible: true });
    expect(gap.commands).toEqual([]);
    const after = drive(gap.plan, Math.ceil(0.2 / DT), { want: 'archive', audible: true });
    // An element that has ended plays again from the start, so no load is needed.
    expect(kinds(after.commands)).toEqual(['play:archive']);
  });

  it('reloads the Archive piece after a failure, rather than replaying the dead element', () => {
    // A play() on an element whose fetch failed is refused with no new error, so a
    // bare replay left the Archive silent for the rest of the visit.
    const inArchive = drive(settledInMain(), 300, { want: 'archive', audible: true }).plan;
    const failed = stepMusicPlan(inArchive, { dt: DT, want: 'archive', audible: true, failed: { archive: true } });
    expect(failed.plan.channels.archive).toMatchObject({ track: 'first-drafts', loaded: null, playing: false });
    const gap = drive(failed.plan, Math.floor((GAP_SECONDS.archive - 0.1) / DT), { want: 'archive', audible: true });
    expect(gap.commands).toEqual([]);
    const after = drive(gap.plan, Math.ceil(0.2 / DT), { want: 'archive', audible: true });
    expect(kinds(after.commands)).toEqual(['load:archive:first-drafts', 'play:archive']);
    // The same with the failure also reported as an end, as the player reports it.
    const both = stepMusicPlan(inArchive, {
      dt: DT, want: 'archive', audible: true, ended: { archive: true }, failed: { archive: true },
    });
    const later = drive(both.plan, Math.ceil((GAP_SECONDS.archive + 0.1) / DT), { want: 'archive', audible: true });
    expect(kinds(later.commands)).toEqual(['load:archive:first-drafts', 'play:archive']);
  });

  it('keeps its place in the rotation while the visitor is in the Archive', () => {
    // main ends while fading out: it advances to the next piece but does not start it.
    const leaving = drive(settledInMain(), 60, { want: 'archive', audible: true });
    const ended = stepMusicPlan(leaving.plan, { dt: DT, want: 'archive', audible: true, ended: { main: true } });
    const away = drive(ended.plan, Math.round(20 / DT), { want: 'archive', audible: true });
    expect(away.commands.some((c) => c.channel === 'main' && c.type !== 'pause')).toBe(false);
    expect(away.plan.channels.main).toMatchObject({ track: 'long-gallery', playing: false, gap: 0 });
    const back = stepMusicPlan(away.plan, { dt: DT, want: 'main', audible: true });
    expect(kinds(back.commands)).toEqual(['load:main:long-gallery', 'play:main']);
  });

  it('does not start a new piece on a channel that is fading out when its gap runs out', () => {
    // Main ends in the atrium; 4 s into its 6 s gap the visitor enters the Archive, so
    // the gap expires 2 s into main's fade-out, while main still has weight. Starting
    // Long Gallery then would only fade it out again within 2 s.
    const ended = stepMusicPlan(settledInMain(), { dt: DT, want: 'main', audible: true, ended: { main: true } });
    const waiting = drive(ended.plan, Math.round(4 / DT), { want: 'main', audible: true });
    const leaving = drive(waiting.plan, Math.round((FADE_SECONDS.sector + 0.5) / DT), { want: 'archive', audible: true });
    expect(leaving.commands.filter((c) => c.channel === 'main')).toEqual([]);
    expect(leaving.plan.channels.main).toMatchObject({ track: 'long-gallery', playing: false, gap: 0 });

    // The same for the Archive's own piece on the way out: it ends, the visitor leaves
    // 1 s later, and its 4 s gap expires 3 s into its fade-out.
    const inArchive = stepMusicPlan(leaving.plan, { dt: DT, want: 'archive', audible: true, ended: { archive: true } });
    const lingering = drive(inArchive.plan, Math.round(1 / DT), { want: 'archive', audible: true });
    const out = drive(lingering.plan, Math.round((FADE_SECONDS.sector + 0.5) / DT), { want: 'main', audible: true });
    expect(out.commands.filter((c) => c.channel === 'archive')).toEqual([]);
  });
});

describe('when nothing can be heard', () => {
  it('lands any fade, pauses what was playing after 0.25 s, and resumes only the active channel', () => {
    const fading = drive(settledInMain(), 120, { want: 'archive', audible: true });
    expect(fading.plan.fade).not.toBe(null);
    const muted = drive(fading.plan, Math.round(0.5 / DT), { want: 'archive', audible: false });
    expect(muted.plan.fade).toBe(null);
    expect(muted.plan.active).toBe('archive');
    const pauses = muted.commands.filter((c) => c.type === 'pause');
    expect(pauses.map((c) => c.channel).sort()).toEqual(['archive', 'main']);
    for (const c of pauses) expect((c.step + 1) * DT).toBeGreaterThanOrEqual(PAUSE_AFTER_SILENT_SECONDS - DT);
    expect(muted.commands.every((c) => c.type === 'pause')).toBe(true);

    const back = stepMusicPlan(muted.plan, { dt: DT, want: 'archive', audible: true });
    expect(kinds(back.commands)).toEqual(['play:archive']);
    expect(back.weights).toEqual({ main: 0, archive: 1 });
  });

  it('still follows the visitor\'s sector, so unmuting starts the right piece', () => {
    const muted = drive(settledInMain(), 30, { want: 'main', audible: false });
    const moved = drive(muted.plan, 30, { want: 'archive', audible: false });
    expect(moved.plan.active).toBe('archive');
    const back = stepMusicPlan(moved.plan, { dt: DT, want: 'archive', audible: true });
    expect(kinds(back.commands)).toEqual(['load:archive:first-drafts', 'play:archive']);
  });

  it('skips the arrival fade for a visitor who was muted on arrival', () => {
    // The bus's own unmute ramp brings the bed in; an 8 s fade on top would make an
    // explicit "sound on" look broken.
    const muted = drive(createMusicPlan(), 60, { want: 'main', audible: false });
    const back = stepMusicPlan(muted.plan, { dt: DT, want: 'main', audible: true });
    expect(back.weights.main).toBe(1);
    expect(kinds(back.commands)).toEqual(['load:main:morning-hall', 'play:main']);
  });

  it('stopAll stops everything at once and keeps what each element holds', () => {
    const fading = deepFreeze(drive(settledInMain(), 120, { want: 'archive', audible: true }).plan);
    const stopped = stopAll(fading);
    expect(stopped.fade).toBe(null);
    expect(stopped.active).toBe('archive');
    for (const ch of CHANNELS) expect(stopped.channels[ch].playing, ch).toBe(false);
    expect(stopped.channels.main.loaded).toBe('morning-hall');
    expect(fading.channels.main.playing).toBe(true);
    const back = stepMusicPlan(stopped, { dt: DT, want: 'archive', audible: true });
    expect(kinds(back.commands)).toEqual(['play:archive']);
  });
});

describe('disabled channels, and what the reducer refuses to do', () => {
  it('never plays a channel the player has given up on', () => {
    const { commands } = drive(createMusicPlan(), 600, { want: 'main', audible: true, disabled: { main: true } });
    expect(commands).toEqual([]);
  });

  it('pauses a playing channel once it is disabled', () => {
    const { commands } = drive(settledInMain(), 60, { want: 'main', audible: true, disabled: { main: true } });
    expect(kinds(commands)).toEqual(['pause:main']);
  });

  it('keeps the current state when the sector names no channel, or something that is not one', () => {
    const settled = settledInMain();
    for (const want of [null, undefined, 'graphics', 'atrium', 42]) {
      const r = drive(settled, 60, { want, audible: true });
      expect(r.commands, String(want)).toEqual([]);
      expect(r.plan.active, String(want)).toBe('main');
      expect(r.plan.fade, String(want)).toBe(null);
    }
  });

  it('never mutates its input, returns cloneable output, and ignores a nonsense dt', () => {
    const frozen = deepFreeze(drive(settledInMain(), 30, { want: 'archive', audible: true }).plan);
    const snapshot = structuredClone(frozen);
    const r = stepMusicPlan(frozen, { dt: DT, want: 'main', audible: true, ended: { archive: true } });
    expect(frozen).toEqual(snapshot);
    expect(() => structuredClone(r)).not.toThrow();
    expect(structuredClone(r)).toEqual(r);

    for (const dt of [NaN, -1, Infinity, undefined, '0.5']) {
      const same = stepMusicPlan(frozen, { dt, want: 'archive', audible: true });
      expect(same.plan.fade.elapsed, String(dt)).toBe(frozen.fade.elapsed);
      expect(same.plan.channels.main.gap, String(dt)).toBe(frozen.channels.main.gap);
    }
  });

  it('starts from a fresh plan when handed something that is not one', () => {
    for (const plan of [undefined, null, 0, '', {}, []]) {
      const r = stepMusicPlan(plan, { dt: 0, want: 'main', audible: true });
      expect(kinds(r.commands), JSON.stringify(plan)).toEqual(['load:main:morning-hall', 'play:main']);
    }
    expect(stepMusicPlan()).toMatchObject({ commands: [], weights: { main: 0, archive: 0 } });
  });
});
