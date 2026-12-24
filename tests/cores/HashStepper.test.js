import { describe, it, expect } from 'vitest';
import { HashStepper } from '../../src/exhibits/spellChecker/core/HashStepper.js';

/** Runs step() to completion, collecting every event in order. */
function runToCompletion(stepper) {
  const events = [];
  let done = false;
  let guard = 0;
  while (!done) {
    const result = stepper.step();
    events.push(...result.events);
    done = result.done;
    guard += 1;
    if (guard > 1000) throw new Error('runToCompletion: stepper never finished');
  }
  return events;
}

describe('HashStepper', () => {
  it('exposes the registry-required contract: reset/step/state/events', () => {
    const stepper = new HashStepper({ buckets: 8, modulus: 1009 });
    expect(typeof stepper.reset).toBe('function');
    expect(typeof stepper.step).toBe('function');
    expect(stepper.state).toBeDefined();
    expect(stepper.events).toBeDefined();
  });

  it('feeds the wheel one character per step during the hashing phase', () => {
    const stepper = new HashStepper({ buckets: 8, modulus: 1009 });
    stepper.submit('cat', 'lookup');
    expect(stepper.state.phase).toBe('hashing');

    const { events: firstEvents } = stepper.step();
    expect(firstEvents).toEqual([{ type: 'wheel', char: 'c', code: 99, value: expect.any(Number) }]);
    expect(stepper.state.wheelSteps).toHaveLength(1);
    expect(stepper.state.charsRemaining).toBe(2);
  });

  it('the wheel value after all characters are fed matches a one-shot RollingHash of the same word', () => {
    const stepper = new HashStepper({ buckets: 8, modulus: 1009 });
    stepper.submit('museum', 'lookup');
    while (stepper.state.phase === 'hashing') stepper.step();
    // Reconstruct independently via the wheel's own one-shot hash() for the same config.
    const expected = new (stepper.wheel.constructor)({ base: stepper.base, modulus: stepper.modulus }).hash('museum');
    expect(stepper.state.wheelValue).toBe(expected);
  });

  it('inserting then looking up the same word finds it, with real HashTable state underneath', () => {
    const stepper = new HashStepper({ buckets: 16, modulus: 1009 });
    stepper.submit('museum', 'insert');
    runToCompletion(stepper);
    expect(stepper.state.lastOutcome.inserted).toBe(true);
    expect(stepper.state.size).toBe(1);

    stepper.submit('museum', 'lookup');
    runToCompletion(stepper);
    expect(stepper.state.lastOutcome.found).toBe(true);
  });

  it('looking up an absent word reports found:false with the full chain\'s probe count', () => {
    const stepper = new HashStepper({ buckets: 16, modulus: 1009 });
    stepper.submit('gallery', 'lookup');
    runToCompletion(stepper);
    expect(stepper.state.lastOutcome.found).toBe(false);
    expect(stepper.state.lastProbeCount).toBe(0); // empty table: nothing to probe
  });

  it('forcing a real collision: two words land in the same bucket and both stay retrievable', () => {
    const stepper = new HashStepper({ buckets: 8, base: 31, modulus: 1009 });
    stepper.submit('aaa', 'insert');
    runToCompletion(stepper);
    stepper.submit('bbr', 'insert');
    runToCompletion(stepper);

    const bucketA = stepper.table.lookup('aaa').bucket;
    const bucketB = stepper.table.lookup('bbr').bucket;
    expect(bucketA).toBe(bucketB);
    expect(stepper.state.chains[bucketA]).toEqual(['aaa', 'bbr']);

    stepper.submit('aaa', 'lookup');
    runToCompletion(stepper);
    expect(stepper.state.lastOutcome.found).toBe(true);
    const cleanProbes = stepper.state.lastProbeCount;

    stepper.submit('bbr', 'lookup');
    runToCompletion(stepper);
    expect(stepper.state.lastOutcome.found).toBe(true);
    const chainedProbes = stepper.state.lastProbeCount;

    // 'bbr' sits one slot deeper in the chain than 'aaa', so it costs strictly
    // more probes to find — the exhibit's whole "collisions cost something" claim.
    expect(chainedProbes).toBeGreaterThan(cleanProbes);
    expect(cleanProbes).toBe(1);
    expect(chainedProbes).toBe(2);
  });

  it('preload() inserts without emitting a visible wheel/probe run', () => {
    const stepper = new HashStepper({ buckets: 16, modulus: 1009 });
    stepper.preload('museum');
    expect(stepper.state.size).toBe(1);
    expect(stepper.state.phase).toBe('idle');
    expect(stepper.events).toEqual([]);
  });

  it('reset() empties the table and returns to idle', () => {
    const stepper = new HashStepper({ buckets: 16, modulus: 1009 });
    stepper.preload('museum');
    stepper.submit('museum', 'lookup');
    runToCompletion(stepper);

    stepper.reset();
    expect(stepper.state.phase).toBe('idle');
    expect(stepper.state.size).toBe(0);
    expect(stepper.state.lastOutcome).toBe(null);
  });

  it('events() drains: reading it twice in a row returns nothing the second time', () => {
    const stepper = new HashStepper({ buckets: 16, modulus: 1009 });
    stepper.submit('cat', 'lookup');
    stepper.step();
    expect(stepper.events.length).toBeGreaterThan(0);
    expect(stepper.events).toEqual([]);
  });

  it('submitting the empty string skips the hashing phase entirely', () => {
    const stepper = new HashStepper({ buckets: 16, modulus: 1009 });
    stepper.submit('', 'lookup');
    expect(stepper.state.phase).not.toBe('hashing');
    expect(stepper.state.wheelValue).toBe(0);
  });

  it('a run replays the exact same event sequence when repeated after reset', () => {
    const stepper = new HashStepper({ buckets: 16, modulus: 1009 });
    stepper.preload('museum');
    stepper.submit('museum', 'lookup');
    const first = runToCompletion(stepper);

    stepper.reset();
    stepper.preload('museum');
    stepper.submit('museum', 'lookup');
    const second = runToCompletion(stepper);

    expect(second).toEqual(first);
  });

  it('every event is structurally cloneable', () => {
    const stepper = new HashStepper({ buckets: 16, modulus: 1009 });
    stepper.submit('museum', 'insert');
    const events = runToCompletion(stepper);
    expect(() => structuredClone(events)).not.toThrow();
  });
});
