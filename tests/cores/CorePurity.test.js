import {
  describe, it, expect, vi, afterEach,
} from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, extname, sep, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Real enforcement of the project's governing rule: every exhibit core
 * imports nothing from three.js, Rapier, or troika, touches no DOM/BOM
 * global, and has no time source — no transitively, no dynamically, no
 * matter how deep in a method body the touch happens.
 *
 * This replaces a text-scan (regex over each file's own source) that missed:
 * a core transitively pulling in three via another module (e.g. importing
 * PALETTE from Materials.js); a dynamic `await import('three')`;
 * `globalThis.document`/destructured `document`; `localStorage`, `fetch`,
 * `performance.now()`, `setTimeout`; and an exhibit with no core at all.
 *
 * The approach actually executes each core's import graph with three,
 * Rapier and troika wired to throw on import (so a transitive or dynamic
 * import is caught for free, not by pattern-matching source text), and with
 * document/window/localStorage/fetch/performance/setTimeout stubbed to
 * throw on touch. It then generically instantiates every exported class and
 * calls every one of its own methods (best-effort: constructor/call
 * attempts that fail for ordinary reasons — wrong arity, a null a real
 * argument would have provided — are silently skipped; only our own tagged
 * violation is treated as a finding), so an impurity hidden inside a method
 * body — not just at module top level — is caught too.
 */

const FORBIDDEN_MODULES = ['three', '@dimforge/rapier3d-compat', 'troika-three-text'];
// The audio globals arrived with src/core/audio: the pure sound cores sit one directory
// away from the runtime that owns the AudioContext and the media elements, and a single
// stray `new AudioContext()` or `navigator.userActivation` read would make a rule about
// levels depend on the browser it happens to run in.
const FORBIDDEN_GLOBALS = [
  'document', 'window', 'localStorage', 'fetch', 'performance', 'setTimeout',
  'AudioContext', 'webkitAudioContext', 'Audio', 'navigator',
];

class CorePurityViolation extends Error {
  constructor(subject) {
    super(`core touched forbidden dependency: ${subject}`);
    this.name = 'CorePurityViolation';
    this.subject = subject;
  }
}

function throwingHandle(subject) {
  // A plain function, not an arrow, as the proxy target. A proxy is only constructible
  // when its target is, so over an arrow `new AudioContext()` threw a TypeError ("not a
  // constructor") before the construct trap ever ran, and the guard read that as an
  // ordinary wrong-arguments failure and passed the file.
  return new Proxy(function forbidden() {}, {
    get(_t, prop) {
      if (prop === Symbol.toPrimitive || prop === 'then') return undefined;
      throw new CorePurityViolation(subject);
    },
    apply() { throw new CorePurityViolation(subject); },
    construct() { throw new CorePurityViolation(subject); },
  });
}

function walk(dir, found = []) {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, found);
    else if (extname(full) === '.js') found.push(full);
  }
  return found;
}

/**
 * Every .js file living under an exhibits/<name>/core/ directory, plus the engine's own
 * pure sound cores in src/core/audio/ (Soundscape, MusicPlan). The impure audio
 * runtime lives in src/audio/ precisely so this directory can be walked whole.
 */
function coreFiles() {
  return [
    ...walk(join('src', 'exhibits')).filter((f) => f.includes(`${sep}core${sep}`)),
    ...walk(join('src', 'core', 'audio')),
  ];
}

function isClassLike(fn) {
  return /^class[\s{]/.test(Function.prototype.toString.call(fn));
}

const CONSTRUCT_CANDIDATES = [[], [''], [0], [[]], [{}], [[], {}]];
const CALL_CANDIDATES = [
  [], [''], [0], [[]], [{}],
  [{ type: 'number', value: 1, id: 0, token: { position: 0 } }],
];

/**
 * Vitest's module runner wraps an error thrown from a vi.doMock factory (or
 * surfaced through a dynamic `import()` it intercepts) in its own Error,
 * with our error attached as `.cause`, rather than letting it propagate
 * as-is. Unwrap one level before deciding whether a catch was one of ours.
 */
function asPurityViolation(err) {
  if (err instanceof CorePurityViolation) return err;
  if (err?.cause instanceof CorePurityViolation) return err.cause;
  return null;
}

/** Attempt to build an instance; only a CorePurityViolation counts as a finding. */
function tryConstruct(Klass, label, violations) {
  for (const args of CONSTRUCT_CANDIDATES) {
    try {
      return new Klass(...args);
    } catch (err) {
      const real = asPurityViolation(err);
      if (real) {
        violations.push({ label, subject: real.subject });
        return null;
      }
      // Any other error just means this candidate's arguments were wrong
      // shape for this constructor — try the next one.
    }
  }
  return null;
}

async function tryCall(fn, label, violations) {
  for (const args of CALL_CANDIDATES) {
    try {
      const result = fn(...args);
      if (result && typeof result.then === 'function') await result;
      return;
    } catch (err) {
      const real = asPurityViolation(err);
      if (real) {
        violations.push({ label, subject: real.subject });
        return;
      }
    }
  }
}

function ownMethodNames(instance) {
  const proto = Object.getPrototypeOf(instance);
  if (!proto || proto === Object.prototype) return [];
  return Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor');
}

async function pokeInstance(instance, label, violations) {
  for (const name of ownMethodNames(instance)) {
    const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(instance), name);
    try {
      if (desc.get) {
        void instance[name];
      } else if (typeof desc.value === 'function') {
        await tryCall((...args) => instance[name](...args), `${label}.${name}`, violations);
      }
    } catch (err) {
      const real = asPurityViolation(err);
      if (real) violations.push({ label: `${label}.${name}`, subject: real.subject });
    }
  }
}

/** Dynamically import `file` fresh, with forbidden modules/globals wired to throw. */
async function probeFile(file) {
  vi.resetModules();
  for (const spec of FORBIDDEN_MODULES) {
    vi.doMock(spec, () => { throw new CorePurityViolation(spec); });
  }
  for (const g of FORBIDDEN_GLOBALS) {
    vi.stubGlobal(g, throwingHandle(g));
  }

  const violations = [];
  try {
    const url = `${pathToFileURL(resolve(file)).href}?probe=${Date.now()}-${Math.random()}`;
    const mod = await import(url);

    for (const [name, exported] of Object.entries(mod)) {
      if (typeof exported !== 'function') continue;
      const label = `${file}#${name}`;
      if (isClassLike(exported)) {
        const instance = tryConstruct(exported, label, violations);
        if (instance) await pokeInstance(instance, label, violations);
      } else {
        await tryCall(exported, label, violations);
      }
    }
  } catch (err) {
    const real = asPurityViolation(err);
    if (real) {
      violations.push({ label: file, subject: real.subject });
    } else {
      throw err;
    }
  } finally {
    vi.unstubAllGlobals();
    for (const spec of FORBIDDEN_MODULES) vi.doUnmock(spec);
  }
  return violations;
}

describe('architectural guard: exhibit core purity', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('finds at least one core file', () => {
    expect(coreFiles().length).toBeGreaterThan(0);
  });

  it('includes the pure sound cores, not only the exhibit ones', () => {
    const files = coreFiles();
    expect(files).toContain(join('src', 'core', 'audio', 'Soundscape.js'));
    expect(files).toContain(join('src', 'core', 'audio', 'MusicPlan.js'));
  });

  it('never imports a presenter from a core', () => {
    const offenders = coreFiles().filter((file) =>
      /from\s+['"][^'"]*presenter/.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it(
    'never reaches three.js, Rapier, troika, the DOM, storage, network, or a ' +
    'clock — transitively or dynamically, from anywhere in the module',
    async () => {
      const offenders = [];
      for (const file of coreFiles()) {
        const violations = await probeFile(file);
        if (violations.length > 0) offenders.push({ file, violations });
      }
      expect(offenders).toEqual([]);
    },
    // 30 s, not vitest's default 5 s.
    //
    // This guard executes every core's import graph once, with the forbidden
    // modules aliased to throw, and then instantiates and pokes every exported
    // class. Its cost therefore grows with the number of cores in the museum: 55
    // files at the time of writing, taking around 2.7 s in the common case.
    //
    // That growth had been quietly eating the default budget. The suite was
    // reported as flaky at roughly 1 in 8-15 runs for two milestones and recorded
    // as an unreproduced flake, on the assumption that the guard
    // was leaking a stubbed global. It was not: running the suite verbosely until
    // it failed showed the single failure every time was
    // "Test timed out in 5000ms" on this test and nothing else. A slow test one
    // scheduling hiccup away from its limit looks exactly like a flaky test, and
    // is far more likely.
    30_000,
  );
});
