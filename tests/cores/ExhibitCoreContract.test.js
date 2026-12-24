import { describe, it, expect } from 'vitest';
import { ExhibitRegistry } from '../../src/exhibits/ExhibitRegistry.js';
import { HelloWorldPedestal } from '../../src/exhibits/helloWorld/presenter/HelloWorldPedestal.js';

/**
 * Architectural guard: every exhibit registered in ExhibitRegistry must
 * expose the documented core contract — reset(), step(), state, events —
 * not just *some* exhibit somewhere in the museum.
 *
 * CorePurity.test.js checks the shape of files under exhibits/<name>/core/;
 * it says nothing about whether a *registered* exhibit actually has a core,
 * or whether that core honours the contract every presenter is written
 * against. Before this test, an exhibit with no core at all — or a core
 * missing reset/step/state/events — registered and shipped with zero
 * failures, as long as at least one other exhibit in the museum happened to
 * be well-behaved (the aggregate CorePurity checks look at files, not at
 * what's actually registered).
 *
 * `HelloWorldPedestal` is constructed directly — the same class the real
 * atrium wing registers (see world/wings/Atrium.js) — without calling
 * `.build(ctx)`: `.core` is assigned in the constructor, and `.build()`
 * only adds 3D geometry, which needs a full materials/physics/assets ctx
 * (and troika text needing a real browser) this suite deliberately avoids.
 */

const CONTRACT_METHODS = ['reset', 'step'];
const CONTRACT_PROPERTIES = ['state', 'events'];

/** Everything the contract requires that `core` is missing, or ['core'] if there's no core at all. */
function missingFromContract(core) {
  if (!core) return ['core'];
  const missing = [];
  for (const method of CONTRACT_METHODS) {
    if (typeof core[method] !== 'function') missing.push(method);
  }
  for (const property of CONTRACT_PROPERTIES) {
    if (!(property in core)) missing.push(property);
  }
  return missing;
}

function auditRegistry(registry) {
  const offenders = [];
  for (const exhibit of registry.all) {
    const missing = missingFromContract(exhibit.core);
    if (missing.length > 0) offenders.push({ id: exhibit.id, missing });
  }
  return offenders;
}

/** Mirrors buildAtrium's registration of the real, shipping exhibit. */
function realRegistry() {
  const registry = new ExhibitRegistry();
  registry.register(new HelloWorldPedestal({ position: { x: 0, y: 0, z: -2.0 } }));
  return registry;
}

describe('architectural guard: every registered exhibit exposes its core contract', () => {
  it('finds at least one registered exhibit', () => {
    expect(realRegistry().all.length).toBeGreaterThan(0);
  });

  it('the real museum registry has no exhibit missing reset/step/state/events', () => {
    expect(auditRegistry(realRegistry())).toEqual([]);
  });

  it('missingFromContract flags an exhibit with no core at all', () => {
    expect(missingFromContract(null)).toEqual(['core']);
    expect(missingFromContract(undefined)).toEqual(['core']);
  });

  it('missingFromContract flags a core missing individual contract members', () => {
    expect(missingFromContract({ reset() {}, step() {}, state: {} })).toEqual(['events']);
    expect(missingFromContract({ state: {}, events: [] })).toEqual(['reset', 'step']);
    expect(missingFromContract({ reset() {}, step() {}, state: {}, events: [] })).toEqual([]);
  });

  it('does not let one well-behaved exhibit hide a broken one elsewhere in the registry', () => {
    const registry = new ExhibitRegistry();
    registry.register(new HelloWorldPedestal({ position: { x: 0, y: 0, z: 0 } }));
    // A second, broken exhibit — the exact hole this guard exists for: an
    // exhibit with no core at all, sitting right next to a perfectly good one.
    registry.register({ id: 'broken-wing-exhibit', core: null });

    expect(auditRegistry(registry)).toEqual([
      { id: 'broken-wing-exhibit', missing: ['core'] },
    ]);
  });

  it('catches a registered exhibit whose core is missing part of the contract', () => {
    const registry = new ExhibitRegistry();
    registry.register(new HelloWorldPedestal({ position: { x: 0, y: 0, z: 0 } }));
    registry.register({
      id: 'half-core-exhibit',
      // Has state/events but no reset()/step() — e.g. a core that forgot to
      // implement the stepping half of the contract.
      core: { state: {}, events: [] },
    });

    expect(auditRegistry(registry)).toEqual([
      { id: 'half-core-exhibit', missing: ['reset', 'step'] },
    ]);
  });
});
