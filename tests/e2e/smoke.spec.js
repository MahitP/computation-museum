import { test, expect } from '@playwright/test';
import { LOCOMOTION } from '../../src/character/Locomotion.js';
import { CAMERA_QUERY } from '../../src/core/Physics.js';
// Imported rather than hardcoded: these words changed once already (from the
// non-word pair 'aaa'/'bbr' to real dictionary words) and the literals here
// silently went stale. Sourcing them from the core keeps the test honest.
import { COLLISION_PAIR, DEFAULT_BUCKET_COUNT } from '../../src/exhibits/spellChecker/core/Dictionary.js';

const ready = async (page) => {
  // `window.__museum` is assigned synchronously, before the engine's first
  // rendered frame -- so `character !== undefined` alone can resolve before
  // a single fixed step has run. Measured live in this sandbox: the headless
  // preview renders at only ~2-3 fps (software rasterization, no GPU), so the
  // gap between "object exists" and "simulation has ticked" is not
  // negligible here. `loop.frame > 0` closes it: every test below reads
  // simulation state (activeSectorId, character position after physics has
  // run at least once) that isn't valid before the first onFixed callback.
  await page.waitForFunction(
    () => window.__museum?.character !== undefined && window.__museum.loop.frame > 0,
    null, { timeout: 45_000 },
  );
};

/**
 * Detach rendering once per shared-page group. Every remaining phase in that
 * group drives the simulation itself (loop.advance / a real-time wait with
 * rendering already off), so paying for a software-rasterized frame on every
 * rAF tick buys nothing -- see the individual tests below, and the smoke.spec
 * tests that already relied on this pattern before this file was reorganised
 * around shared pages.
 */
const detachRendering = (page) => page.evaluate(() => window.__museum.loop.onRender.clear());

/**
 * Force `interaction` back to 'free' if an earlier phase in a shared-page
 * group left an exhibit docked, rather than assuming the next phase starts
 * clean. A no-op when already free.
 */
const releaseIfDocked = async (page) => {
  const state = await page.evaluate(() => window.__museum.interaction.state);
  if (state === 'free') return;
  await page.keyboard.press('Escape');
  await page.waitForFunction(
    () => window.__museum.interaction.state === 'free', null, { timeout: 10_000 },
  );
};

// ---------------------------------------------------------------------------
// Boot- and reload-dependent tests. Each of these specifically exercises what
// happens during (or across) a fresh page load, so each keeps its own
// `page.goto('/museum.html')` rather than sharing a page with anything else.
// ---------------------------------------------------------------------------

test('boots without console errors', async ({ page }) => {
  const errors = [];
  // three reports what it has had to correct for (a deprecated shadow type it
  // swapped, a texture it could not upload, a shader that compiled with
  // warnings) as console warnings prefixed 'THREE.', not as errors. Each is a
  // defect in how the museum drives it, so a boot must log none of them either.
  const threeWarnings = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
    if (m.type() === 'warning' && m.text().startsWith('THREE.')) threeWarnings.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/museum.html');
  await ready(page);
  expect(errors).toEqual([]);
  expect(threeWarnings).toEqual([]);
});

test('makes no request to any third-party origin', async ({ page }) => {
  const external = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    // blob: (and data:) URLs are never network requests: they're the
    // browser handing back locally-generated in-memory bytes -- here, the
    // worker scripts troika-three-text spins up for SDF glyph generation and
    // layout (via `URL.createObjectURL(new Blob(...))`). Their `.hostname`
    // is the empty string, not "localhost", even though `.origin` correctly
    // reports the page's own origin -- so this must be checked explicitly or
    // the assertion below flags harmless local worker bootstrapping as a
    // third-party request. Verified live: a boot in this sandbox produces
    // 14-21 such blob: requests and zero data: requests, none resolving to
    // any external host.
    if (url.protocol === 'blob:' || url.protocol === 'data:') return;
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) external.push(request.url());
  });

  await page.goto('/museum.html');
  await ready(page);
  await page.waitForTimeout(3000); // allow lazy font/glyph work to settle

  expect(external).toEqual([]);
});

test('the ledger persists across a reload', async ({ page }) => {
  await page.goto('/museum.html');
  await ready(page);
  await page.evaluate(() => window.__museum.ledger.markOperated('hello-world'));

  await page.reload();
  await ready(page);
  expect(await page.evaluate(() => window.__museum.ledger.has('hello-world'))).toBe(true);
});

test('the loader disappears once boot completes', async ({ page }) => {
  await page.goto('/museum.html');
  await ready(page);
  await page.waitForTimeout(1200);
  await expect(page.locator('#loader')).toHaveCount(0);
});

// ---------------------------------------------------------------------------
// Atrium loop: one boot shared by every test that only needs the atrium and
// the hello-world pedestal it holds. `test.describe.serial` pins these to one
// worker in registration order (already true today, since the config doesn't
// set `fullyParallel`, but this makes the dependency explicit rather than
// accidental). Each phase resets exactly the state the next phase depends on
// -- position via `character.teleport`, dock state via `releaseIfDocked` --
// instead of assuming a clean boot.
// ---------------------------------------------------------------------------

test.describe.serial('atrium loop (shared boot)', () => {
  let page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await page.goto('/museum.html');
    await ready(page);
  });

  test.afterAll(async () => {
    await page.close();
  });

  test('renders a WebGL canvas and loses no context', async () => {
    const canvas = page.locator('canvas');
    await expect(canvas).toBeVisible();
    const lost = await page.evaluate(
      () => window.__museum.engine.renderer.getContext().isContextLost(),
    );
    expect(lost).toBe(false);

    // Detach rendering for every remaining phase in this group -- this is the
    // only phase that actually needs a rendered frame.
    await detachRendering(page);
  });

  test('the character spawns in the atrium and can walk', async () => {
    expect(await page.evaluate(() => window.__museum.museum.activeSectorId)).toBe('atrium');

    // Driven ticks rather than a real-time key hold: rendering is detached
    // for the rest of this group (see above), so a wall-clock wait would
    // just be dead time -- the fixed-step simulation is what moves the
    // character, not the render loop.
    const moved = await page.evaluate(() => {
      const m = window.__museum;
      const before = { ...m.character.position };
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true }));
      for (let i = 0; i < 72; i += 1) m.loop.advance(1 / 60); // 1.2s simulated
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', key: 'w', bubbles: true }));
      const after = { ...m.character.position };
      return Math.hypot(after.x - before.x, after.z - before.z);
    });

    expect(moved).toBeGreaterThan(0.5);
  });

  test('sprinting covers more ground than walking', async () => {
    const travel = (sprint) => page.evaluate((doSprint) => {
      const m = window.__museum;
      m.character.teleport(new (m.character.position.constructor)(0, 1.4, 6));
      const start = { ...m.character.position };
      if (doSprint) {
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft', key: 'Shift', bubbles: true }));
      }
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true }));
      for (let i = 0; i < 60; i += 1) m.loop.advance(1 / 60); // 1s simulated
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', key: 'w', bubbles: true }));
      if (doSprint) {
        document.dispatchEvent(new KeyboardEvent('keyup', { code: 'ShiftLeft', key: 'Shift', bubbles: true }));
      }
      const end = { ...m.character.position };
      return Math.hypot(end.x - start.x, end.z - start.z);
    }, sprint);

    const walked = await travel(false);
    const sprinted = await travel(true);
    expect(sprinted).toBeGreaterThan(walked * 1.3);
  });

  // Addition A (Task 13 brief amendment): the sprint-vs-walk test above only
  // checks a ratio, which a uniform speed bug in either direction would not
  // catch. A rough manual measurement once suggested the character covered
  // ~12 m in ~2.5 s against LOCOMOTION.walkSpeed = 2.6 m/s -- nearly double.
  // This settles it against the real simulation rather than a stopwatch.
  //
  // It does NOT use wall-clock waitForTimeout + rAF the way the other
  // movement tests do. Measured live in this sandbox: the headless preview
  // renders at only ~2-3 fps (no GPU, software rasterization), and Loop's
  // maxSubSteps=5 debt-discard (see src/core/Loop.js) means simulated time
  // falls badly behind wall-clock time whenever a frame is slower than
  // 5 * (1/60) =~ 83 ms -- by design, to prevent a spiral of death, not a bug.
  // A wall-clock version of this test measured 1.78 m moved against a naive
  // expectation of ~8.3 m over the "elapsed" wall-clock time, entirely because
  // of that frame-rate gap, not locomotion. Driving `loop.advance(1/60)`
  // directly (as this task's environment notes anticipated) decouples the
  // measurement from render performance: each call advances exactly one fixed
  // step, so 150 calls is exactly 2.5 s of simulated time regardless of how
  // fast frames actually render.
  test('walking for a known duration covers approximately walkSpeed x time', async () => {
    const STEPS = 150; // 150 * (1/60) s = 2.5 s of simulated time.

    const moved = await page.evaluate((steps) => {
      const m = window.__museum;
      const V = m.character.position.constructor;
      m.character.placeOnFloor(new V(-10, 0, 6));

      // Synthesize the held key the way a real keydown would arrive -- Input
      // listens on `document`, so dispatching here reaches the same handler a
      // real Playwright keyboard event would, but lets us interleave it with
      // manual loop.advance() calls on the same synchronous turn.
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', key: 'd' }));

      // Warm up with D held before measuring: the body turns at most 10 rad/s,
      // walks slower while it is turned away from the commanded direction, and
      // reaches walkSpeed at 10 m/s^2. Half a second covers all three from any
      // starting facing, so what follows is steady walking.
      for (let i = 0; i < 30; i++) m.loop.advance(1 / 60);

      const start = { ...m.character.position };
      for (let i = 0; i < steps; i++) m.loop.advance(1 / 60);
      const end = { ...m.character.position };

      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyD', key: 'd' }));

      return Math.hypot(end.x - start.x, end.z - start.z);
    }, STEPS);

    const simulatedSeconds = STEPS / 60;
    const walkExpected = LOCOMOTION.walkSpeed * simulatedSeconds;

    // Tight tolerance: this is deterministic simulated time, not wall clock,
    // and the warm-up above has already absorbed the turn and the ramp-up, so
    // the remaining slack is float drift over 150 additions of 1/60. Wide
    // enough that it would not mask a genuine speed bug either way, tight
    // enough to be real evidence rather than a rubber-stamped range.
    expect(moved).toBeGreaterThan(walkExpected * 0.95);
    expect(moved).toBeLessThan(walkExpected * 1.05);
  });

  /**
   * Recovery, twice, through the real path.
   *
   * R1 added out-of-bounds recovery and a manual "Stuck?" button and I asserted the
   * visitor could always get back. Nothing covered it, which I found by watching
   * `character.teleport` throw a Rapier borrow error twice from a console poke while
   * inspecting the Archive. That specific throw never reproduced under a controlled
   * sequence and never in this suite - but the gap it exposed was real: a single
   * recovery proves nothing about the second one, and the second is the one a stuck
   * visitor needs. Driven through `loop.advance` so the Simulation's own recovery
   * call site runs, rather than by calling teleport directly and proving nothing
   * about where it is wired.
   */
  test('a visitor who falls out of the world is recovered, and again the second time', async () => {
    const result = await page.evaluate(() => {
      const m = window.__museum;
      const out = [];
      const fallOut = () => {
        // Just below the envelope's floor, which is what falling through a seam
        // actually looks like: MUSEUM_BOUNDS.min.y is -1.5, so recovery is due.
        // Not an extreme coordinate - (400, -80, 0) traps Rapier with an
        // "unreachable" wasm panic on the teleport itself, before any recovery can
        // run, so a test written that way measures the harness and not the museum.
        m.character.teleport({ x: 5, y: -3, z: 0 });
      };
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          fallOut();
          for (let i = 0; i < 30; i += 1) m.loop.advance(1 / 60);
          const p = m.character.position;
          out.push({ attempt, x: p.x, y: p.y, z: p.z, error: null });
        } catch (e) {
          out.push({ attempt, error: String(e && e.message) });
        }
      }
      return out;
    });

    expect(result).toHaveLength(2);
    for (const attempt of result) {
      expect(attempt.error, `attempt ${attempt.attempt} threw`).toBeNull();
      // Back inside the building on both passes, not left in the void.
      expect(attempt.x, `attempt ${attempt.attempt} x`).toBeGreaterThan(-31);
      expect(attempt.x, `attempt ${attempt.attempt} x`).toBeLessThan(133);
      expect(attempt.y, `attempt ${attempt.attempt} y`).toBeGreaterThan(-2);
    }
  });

  test('walls block movement', async () => {
    await page.evaluate(() => {
      const V = window.__museum.character.position.constructor;
      window.__museum.character.teleport(new V(0, 1.4, 8.0));
    });
    // Driven ticks rather than wall clock: with four wings the headless preview
    // renders too slowly for 1600 ms of real time to be a predictable amount of
    // simulated movement (see Loop's maxSubSteps debt-discard).
    const z = await page.evaluate(() => {
      const m = window.__museum;
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS', key: 's', bubbles: true }));
      for (let i = 0; i < 200; i += 1) m.loop.advance(1 / 60);
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyS', key: 's', bubbles: true }));
      return m.character.position.z;
    });
    expect(z).toBeLessThan(9.2);
  });

  test('engaging the pedestal docks the camera, runs the source, and records the visit', async () => {
    // Walk into range of the pedestal at z = -2.
    await page.evaluate(() => {
      const V = window.__museum.character.position.constructor;
      window.__museum.character.teleport(new V(0, 1.4, 0.6));
    });
    // 30 driven steps (0.5s simulated) stands in for the original 400ms
    // real-time wait -- rendering is already detached for this whole group.
    await page.evaluate(() => { for (let i = 0; i < 30; i += 1) window.__museum.loop.advance(1 / 60); });

    expect(await page.evaluate(() => window.__museum.interaction.candidate?.id))
      .toBe('hello-world');

    // Drive the dock and the reveal in simulated time rather than waiting on
    // the wall clock -- see the group-level rendering detach above.
    const run = await page.evaluate(() => {
      const m = window.__museum;
      const core = m.registry.get('hello-world').core;
      const tick = (n) => { for (let i = 0; i < n; i += 1) m.loop.advance(1 / 60); };

      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', key: 'e', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE', key: 'e', bubbles: true }));
      tick(300); // dock dolly

      // Then advance until the reveal settles, capped so a stall fails fast.
      for (let i = 0; i < 2000 && !core.done; i += 1) m.loop.advance(1 / 60);
      return { dock: m.interaction.state, done: core.done, printed: core.state.printed };
    });

    expect(run.dock).toBe('docked');
    expect(run.done).toBe(true);
    expect(run.printed).toEqual(['Hello World']);

    expect(await page.evaluate(() => window.__museum.ledger.has('hello-world'))).toBe(true);

    // This phase deliberately leaves the pedestal docked (matching the
    // original standalone test's behaviour) -- the next phase resets that
    // explicitly via releaseIfDocked rather than assuming.
  });

  test('escape releases the exhibit and restores movement', async () => {
    await releaseIfDocked(page); // the previous phase leaves the pedestal docked

    await page.evaluate(() => {
      const V = window.__museum.character.position.constructor;
      window.__museum.character.teleport(new V(0, 1.4, 0.6));
    });
    await page.evaluate(() => { for (let i = 0; i < 30; i += 1) window.__museum.loop.advance(1 / 60); });

    // Drive the dock, then the release, in simulated time -- same rationale
    // as the rest of this group.
    const outcome = await page.evaluate(() => {
      const m = window.__museum;
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', key: 'e', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE', key: 'e', bubbles: true }));
      for (let i = 0; i < 150 && m.interaction.state !== 'docked'; i += 1) m.loop.advance(1 / 60);
      const docked = m.interaction.state === 'docked';

      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'Escape', key: 'Escape', bubbles: true }));
      for (let i = 0; i < 150 && m.interaction.state !== 'free'; i += 1) m.loop.advance(1 / 60);

      return { docked, freed: m.interaction.state === 'free', focus: m.input.focus };
    });

    expect(outcome.docked).toBe(true);
    expect(outcome.freed).toBe(true);
    expect(outcome.focus).toBe('world');
  });

  test('movement is suppressed while docked', async () => {
    await releaseIfDocked(page); // defensive; the previous phase already ends free

    await page.evaluate(() => {
      const V = window.__museum.character.position.constructor;
      window.__museum.character.teleport(new V(0, 1.4, 0.6));
    });
    await page.evaluate(() => { for (let i = 0; i < 30; i += 1) window.__museum.loop.advance(1 / 60); });

    const moved = await page.evaluate(() => {
      const m = window.__museum;
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', key: 'e', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE', key: 'e', bubbles: true }));
      for (let i = 0; i < 150 && m.interaction.state !== 'docked'; i += 1) m.loop.advance(1 / 60);

      const before = { ...m.character.position };
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true }));
      for (let i = 0; i < 54; i += 1) m.loop.advance(1 / 60); // 0.9s simulated
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', key: 'w', bubbles: true }));
      const after = { ...m.character.position };

      return Math.hypot(after.x - before.x, after.z - before.z);
    });

    expect(moved).toBeLessThan(0.2);
  });
});

// ---------------------------------------------------------------------------
// Wings: one boot shared by every test that walks between wings or exercises
// a wing's own exhibit. Same reset discipline as the atrium group above.
// ---------------------------------------------------------------------------

test.describe.serial('wings (shared boot)', () => {
  let page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await page.goto('/museum.html');
    await ready(page);
    await detachRendering(page);
  });

  test.afterAll(async () => {
    await page.close();
  });

  test('the Foundations wing runs the real parser pipeline end to end', async () => {
    // Guards the registry-snapshot bug: the atrium is built before Interaction
    // is constructed and every other wing after it, so an exhibit belonging to
    // a later wing must still be registered and interactive.
    //
    // Asserted by containment, not by an exhaustive list. An exact list broke on
    // every single exhibit added after it was written -- three times so far --
    // while catching nothing an assertion about the *last* wing does not already
    // catch. `gesture-machine` belongs to the final wing in the manifest, so its
    // presence is the strongest single check that post-boot registration works.
    const ids = await page.evaluate(() => window.__museum.registry.all.map((e) => e.id));
    expect(ids).toContain('hello-world');       // atrium: built before Interaction
    expect(ids).toContain('expression-parser'); // Foundations: the first post-boot wing
    expect(ids).toContain('gesture-machine');   // the last wing in the manifest
    expect(ids.length).toBeGreaterThanOrEqual(8);

    const setup = await page.evaluate(() => {
      const m = window.__museum;
      const ex = m.registry.get('expression-parser');
      const tick = (n) => { for (let i = 0; i < n; i += 1) m.loop.advance(1 / 60); };

      m.character.teleport({ x: ex.position.x, y: 1.2, z: ex.position.z + 2.0 });
      tick(40);
      const candidate = m.interaction.candidate?.id ?? null;

      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', key: 'e', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE', key: 'e', bubbles: true }));
      tick(220);

      return {
        sector: m.museum.activeSectorId,
        candidate,
        dock: m.interaction.state,
        focus: m.input.focus,
      };
    });

    expect(setup.sector).toBe('foundations');
    expect(setup.candidate).toBe('expression-parser');
    expect(setup.dock).toBe('docked');
    expect(setup.focus).toBe('exhibit');

    // Run one expression through the whole machine. Parser semantics -- precedence,
    // associativity, division by zero -- are pinned by 74 unit tests against the
    // cores directly; what this asserts is that the 3D exhibit is genuinely wired
    // to those cores and not to a canned animation.
    const runExpression = (expr) => page.evaluate((source) => {
      const m = window.__museum;
      const ex = m.registry.get('expression-parser');
      ex.terminal.setValue(source);
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', key: 'Enter', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'Enter', key: 'Enter', bubbles: true }));
      // Enter is not consumed until the next fixed step, so `_phase` is still
      // 'idle' right now -- prime a few steps before waiting on it, or the wait
      // below exits immediately without the pipeline ever having started.
      for (let i = 0; i < 5; i += 1) m.loop.advance(1 / 60);
      // Then advance until the replay settles, with a hard cap so a stall fails
      // fast rather than hanging the suite.
      for (let i = 0; i < 1500 && ex._phase !== 'idle'; i += 1) m.loop.advance(1 / 60);
      return {
        phase: ex._phase,
        lex: ex._lexError?.message ?? null,
        parse: ex._parseError?.message ?? null,
        result: ex.evaluationFlow._valueText?.text ?? null,
        astEdges: ex.astView._edges?.length ?? 0,
      };
    }, expr);

    const precedence = await runExpression('12 + 7 * (3 - 1)');
    expect(precedence.phase).toBe('idle');
    expect(precedence.result).toBe('26');
    expect(precedence.astEdges).toBe(6); // seven nodes, six edges

    // A lex error must not leave a stale parse error behind from the prior run.
    const badChar = await runExpression('12 @ 3');
    expect(badChar.lex).toContain('@');
    expect(badChar.parse).toBeNull();

    // And the exhibit recovers cleanly afterwards.
    const recovered = await runExpression('2 + 3 * 4');
    expect(recovered.result).toBe('14');
    expect(recovered.lex).toBeNull();

    expect(await page.evaluate(() => window.__museum.ledger.has('expression-parser'))).toBe(true);

    // This phase deliberately leaves the parser docked -- the next phase
    // (a wing crossing, which needs free movement) releases it explicitly.
  });

  test('walking east from Foundations crosses into Algorithms and the light preset cools', async () => {
    await releaseIfDocked(page); // the previous phase leaves the parser exhibit docked

    // Foundations' east wall opens directly into Algorithms (see
    // world/wings/Foundations.js / Algorithms.js) at world x=9, z centred on
    // -16 -- walk through it and confirm both the sector and the light rig's
    // preset (warm "foundations" -> cooler "algorithms") follow. Driven via
    // loop.advance rather than a real-time keyboard hold: this headless
    // preview's rAF is throttled (see the environment notes other tests in
    // this file already rely on this pattern for), so a fixed wall-clock wait
    // is not a reliable amount of simulated travel.
    await page.evaluate(() => {
      const V = window.__museum.character.position.constructor;
      window.__museum.character.teleport(new V(7, 1.4, -16));
    });
    await page.evaluate(() => { for (let i = 0; i < 5; i += 1) window.__museum.loop.advance(1 / 60); });
    expect(await page.evaluate(() => window.__museum.museum.activeSectorId)).toBe('foundations');
    expect(await page.evaluate(() => window.__museum.museum.lightRig.preset)).toBe('foundations');

    const after = await page.evaluate(() => {
      const m = window.__museum;
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', key: 'd', bubbles: true }));
      for (let i = 0; i < 180; i += 1) m.loop.advance(1 / 60); // 3s simulated, +x through the opening
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyD', key: 'd', bubbles: true }));
      return { sector: m.museum.activeSectorId, preset: m.museum.lightRig.preset, x: m.character.position.x };
    });

    expect(after.x).toBeGreaterThan(9);
    expect(after.sector).toBe('algorithms');
    expect(after.preset).toBe('algorithms');
  });

  test('the Algorithms wing runs the real search cores: BFS then A* on the same maze, ' +
    'A* expanding fewer nodes for an equally short path, and the reset lever regenerates it',
    async () => {
      expect(await page.evaluate(() => window.__museum.registry.get('maze-explorer') !== null))
        .toBe(true);

      const setup = await page.evaluate(() => {
        const m = window.__museum;
        const ex = m.registry.get('maze-explorer');
        const tick = (n) => { for (let i = 0; i < n; i += 1) m.loop.advance(1 / 60); };
        const key = (code, k) => {
          document.dispatchEvent(new KeyboardEvent('keydown', { code, key: k, bubbles: true }));
          document.dispatchEvent(new KeyboardEvent('keyup', { code, key: k, bubbles: true }));
        };

        // Approach at operatePosition, through placeOnFloor (it is a floor
        // point). It sits behind the dock camera, outside the engage radius, and
        // once made `candidate` null here; nearestExhibit now also captures
        // within 0.75 m of it, so that E works where Escape leaves a visitor.
        // Standing there is also what engaging does, so the approach cannot put
        // the capsule anywhere the apparatus might be.
        m.character.placeOnFloor(ex.operatePosition);
        tick(40);
        const candidate = m.interaction.candidate?.id ?? null;

        key('KeyE', 'e');
        tick(5);
        key('KeyE', 'e');
        tick(90);

        return {
          sector: m.museum.activeSectorId, candidate, dock: m.interaction.state, focus: m.input.focus,
        };
      });

      expect(setup.sector).toBe('algorithms');
      expect(setup.candidate).toBe('maze-explorer');
      expect(setup.dock).toBe('docked');
      expect(setup.focus).toBe('exhibit');

      // Run BFS to completion, then A* to completion on the identical maze
      // (same seed, untouched by the reset lever) -- the exhibit's whole
      // thesis: A* must expand strictly fewer nodes for a path of the same
      // length. Real cores, real stepper, not a canned trace.
      const runResult = await page.evaluate(() => {
        const m = window.__museum;
        const ex = m.registry.get('maze-explorer');
        const tick = (n) => { for (let i = 0; i < n; i += 1) m.loop.advance(1 / 60); };
        const key = (code, k) => {
          document.dispatchEvent(new KeyboardEvent('keydown', { code, key: k, bubbles: true }));
          document.dispatchEvent(new KeyboardEvent('keyup', { code, key: k, bubbles: true }));
        };
        const type = (ch) => {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
          document.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true }));
        };

        type('1'); // BFS
        tick(1);
        type('='); tick(1); type('='); tick(1); type('='); tick(1); // speed level 3 (MAX / fast-forward)
        key('Enter', 'Enter');
        for (let i = 0; i < 20 && !ex._done; i += 1) tick(1);
        const bfs = { expansions: ex.core.state.expansions, pathLength: ex.core.state.path.length, done: ex._done };

        type('3'); // A*, on the same grid/start/goal -- the seed was never touched
        tick(1);
        key('Enter', 'Enter');
        for (let i = 0; i < 20 && !ex._done; i += 1) tick(1);
        const astar = {
          expansions: ex.core.state.expansions,
          pathLength: ex.core.state.path.length,
          done: ex._done,
          prevExpansions: ex._prevExpansions,
          prevPathLength: ex._prevPathLength,
        };

        const seedBeforeReset = ex._seed;
        const gridBeforeReset = ex._grid.cells.join('');
        type('r'); // reset lever: new seed, new wall layout
        tick(1);
        const reset = {
          seedChanged: ex._seed !== seedBeforeReset,
          gridChanged: ex._grid.cells.join('') !== gridBeforeReset,
          expansionsCleared: ex.core.state.expansions === 0,
          prevCleared: ex._prevExpansions === null,
        };

        return { bfs, astar, reset };
      });

      expect(runResult.bfs.done).toBe(true);
      expect(runResult.astar.done).toBe(true);
      // The teaching claim, verified against the live, running exhibit rather
      // than the cores in isolation: A* finds a path of the same length as
      // BFS while expanding strictly fewer nodes.
      expect(runResult.astar.pathLength).toBe(runResult.bfs.pathLength);
      expect(runResult.astar.expansions).toBeLessThan(runResult.bfs.expansions);
      expect(runResult.astar.prevExpansions).toBe(runResult.bfs.expansions);
      expect(runResult.astar.prevPathLength).toBe(runResult.bfs.pathLength);

      expect(runResult.reset.seedChanged).toBe(true);
      expect(runResult.reset.gridChanged).toBe(true);
      expect(runResult.reset.expansionsCleared).toBe(true);
      expect(runResult.reset.prevCleared).toBe(true);

      await releaseIfDocked(page);
      expect(await page.evaluate(() => window.__museum.input.focus)).toBe('world');
      expect(await page.evaluate(() => window.__museum.ledger.has('maze-explorer'))).toBe(true);
    });

  test('walking east from Algorithms crosses into Data Structures and the light preset follows', async () => {
    // Algorithms' east wall opens directly into Data Structures (see
    // world/wings/Algorithms.js / DataStructures.js) at world x=25, z centred
    // on -16 -- walk through it and confirm both the sector and the light
    // rig's preset follow. Driven via loop.advance rather than a real-time
    // keyboard hold, for the same reason the Foundations->Algorithms crossing
    // test above is: this headless preview's rAF is throttled.
    await page.evaluate(() => {
      const V = window.__museum.character.position.constructor;
      window.__museum.character.teleport(new V(23, 1.4, -16));
    });
    await page.evaluate(() => { for (let i = 0; i < 5; i += 1) window.__museum.loop.advance(1 / 60); });
    expect(await page.evaluate(() => window.__museum.museum.activeSectorId)).toBe('algorithms');
    expect(await page.evaluate(() => window.__museum.museum.lightRig.preset)).toBe('algorithms');

    const after = await page.evaluate(() => {
      const m = window.__museum;
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', key: 'd', bubbles: true }));
      for (let i = 0; i < 240; i += 1) m.loop.advance(1 / 60); // 4s simulated, +x through the opening
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyD', key: 'd', bubbles: true }));
      return { sector: m.museum.activeSectorId, preset: m.museum.lightRig.preset, x: m.character.position.x };
    });

    expect(after.x).toBeGreaterThan(25);
    expect(after.sector).toBe('dataStructures');
    expect(after.preset).toBe('dataStructures');
  });

  test('the Data Structures wing runs the real hash cores: a typed word hashes and lands in its '
    + 'bucket, a forced collision chains two words that both stay retrievable, and the chained '
    + 'lookup costs strictly more probes than a clean one',
  async () => {
    expect(await page.evaluate(() => window.__museum.registry.get('spell-checker') !== null))
      .toBe(true);

    const setup = await page.evaluate(() => {
      const m = window.__museum;
      const ex = m.registry.get('spell-checker');
      const tick = (n) => { for (let i = 0; i < n; i += 1) m.loop.advance(1 / 60); };

      m.character.teleport({ x: ex.position.x, y: 1.2, z: ex.position.z + 2.2 });
      tick(40);
      const candidate = m.interaction.candidate?.id ?? null;

      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', key: 'e', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE', key: 'e', bubbles: true }));
      tick(150);

      return {
        sector: m.museum.activeSectorId, candidate, dock: m.interaction.state, focus: m.input.focus,
      };
    });

    expect(setup.sector).toBe('dataStructures');
    expect(setup.candidate).toBe('spell-checker');
    expect(setup.dock).toBe('docked');
    expect(setup.focus).toBe('exhibit');

    // Type a real dictionary word and drive the hash+probe run to completion
    // one fixed step at a time -- the wheel's own stepper (HashStepper), not a
    // canned trace. 'tre' is confirmed (offline, against the exact same
    // generateDictionary()) to land alone in its bucket -- bucket 90, chain size
    // 1 -- so it doubles as the
    // "clean" probe-count baseline below.
    const clean = await page.evaluate(() => {
      const m = window.__museum;
      const ex = m.registry.get('spell-checker');
      const tick = (n) => { for (let i = 0; i < n; i += 1) m.loop.advance(1 / 60); };
      const typeWord = (word) => {
        for (const ch of word) {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
          document.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true }));
        }
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
        document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
      };

      typeWord('about');
      tick(1);
      for (let i = 0; i < 400 && ex._running; i += 1) tick(1);
      return {
        done: !ex._running,
        outcome: ex.core.state.lastOutcome,
        probes: ex.core.state.lastProbeCount,
        bufferAfter: ex.console.value,
      };
    });

    expect(clean.done).toBe(true);
    expect(clean.outcome.found).toBe(true);
    expect(clean.probes).toBe(1);
    // The typed buffer must clear after a normal lookup submit -- otherwise a
    // visitor's next word silently concatenates onto this one instead of
    // replacing it.
    expect(clean.bufferAfter).toBe('');

    // Force the real collision (the labelled, guaranteed way in -- COLLISION_PAIR
    // under DEFAULT_HASH_CONFIG/DEFAULT_BUCKET_COUNT), then look each word up
    // individually to prove both remain retrievable in the same bucket.
    // The pair is passed in rather than closed over: page.evaluate runs in the
    // browser context, where this file's Node-side imports do not exist.
    const collision = await page.evaluate((pair) => {
      const m = window.__museum;
      const ex = m.registry.get('spell-checker');
      const tick = (n) => { for (let i = 0; i < n; i += 1) m.loop.advance(1 / 60); };
      const typeWord = (word) => {
        for (const ch of word) {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
          document.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true }));
        }
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
        document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
      };

      document.dispatchEvent(new KeyboardEvent('keydown', { key: '!', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keyup', { key: '!', bubbles: true }));
      tick(1);
      for (let i = 0; i < 400 && ex._running; i += 1) tick(1);
      const bucket = ex.core.state.lastOutcome.bucket;
      const chain = ex.core.state.chains[bucket];

      typeWord(pair[0]);
      tick(1);
      for (let i = 0; i < 400 && ex._running; i += 1) tick(1);
      const lookupA = { probes: ex.core.state.lastProbeCount, found: ex.core.state.lastOutcome.found };

      typeWord(pair[1]);
      tick(1);
      for (let i = 0; i < 400 && ex._running; i += 1) tick(1);
      const lookupB = { probes: ex.core.state.lastProbeCount, found: ex.core.state.lastOutcome.found };

      return { chain, lookupA, lookupB, loadFactor: ex.core.state.loadFactor, size: ex.core.state.size };
    }, [...COLLISION_PAIR]);

    // The separate-chaining claim, verified against the live, running exhibit
    // rather than the core in isolation: both forced words share one bucket
    // and both are still found by an independent lookup afterwards.
    expect(collision.chain).toEqual([...COLLISION_PAIR]);
    expect(collision.lookupA.found).toBe(true);
    expect(collision.lookupB.found).toBe(true);
    // The second word sits one slot deeper in the chain than the first, so the chained
    // lookup costs strictly more probes than the earlier clean one -- the
    // exhibit's "collisions cost something" claim, measured live.
    expect(collision.lookupB.probes).toBeGreaterThan(clean.probes);
    expect(collision.lookupA.probes).toBe(1);
    expect(collision.lookupB.probes).toBe(2);
    expect(collision.loadFactor).toBeCloseTo(collision.size / DEFAULT_BUCKET_COUNT, 10);

    await releaseIfDocked(page);
    expect(await page.evaluate(() => window.__museum.input.focus)).toBe('world');
    expect(await page.evaluate(() => window.__museum.ledger.has('spell-checker'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Character and camera: one boot shared by the checks that the character is
// stood on floors (never in them), that candidacy is decided from the feet,
// that the body faces where it walks, and that the follow camera stays out of
// walls and ceilings. Rendering is detached and everything is driven in fixed
// steps, as in the groups above; the two checks that need the draw path
// (hiding the body, interpolation) call it themselves.
// ---------------------------------------------------------------------------

test.describe.serial('character and camera (shared boot)', () => {
  let page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await page.goto('/museum.html');
    await ready(page);
    await detachRendering(page);
  });

  test.afterAll(async () => {
    await page.close();
  });

  /**
   * Engaging used to teleport the capsule centre onto the operatePosition, a
   * floor point: the robot was buried 0.79 m, to the neck, and stayed buried
   * after release. Now it is stood on the floor, hidden while docked, shown on
   * release, and the exhibit is a candidate again from where Escape left it.
   */
  test('engaging keeps the floor height and hides the body; after Escape it shows and E works again', async () => {
    const r = await page.evaluate(() => {
      const m = window.__museum;
      const V = m.character.position.constructor;
      const tick = (n) => { for (let i = 0; i < n; i += 1) m.loop.advance(1 / 60); };
      const key = (code, k) => {
        document.dispatchEvent(new KeyboardEvent('keydown', { code, key: k, bubbles: true }));
        document.dispatchEvent(new KeyboardEvent('keyup', { code, key: k, bubbles: true }));
      };

      // Looking off to one side before engaging. Engaging turns the body to
      // the pedestal (yaw 0); the release must come back behind it, at 0, not
      // at this pre-dock 1.0 rad, which put the camera beside the body.
      m.cameraRig.yaw = 1.0;
      m.character.teleport(new V(0, 0.79, 0.6));
      tick(30);
      const approach = m.interaction.candidate?.id ?? null;

      key('KeyE', 'e');
      tick(120);
      const docked = {
        state: m.interaction.state, y: m.character.position.y, visible: m.character.object3D.visible,
      };

      key('Escape', 'Escape');
      tick(90);
      const yawGap = m.cameraRig.yaw - m.character.yaw;
      const released = {
        state: m.interaction.state,
        y: m.character.position.y,
        visible: m.character.object3D.visible,
        candidate: m.interaction.candidate?.id ?? null,
        // Released behind the body as it now faces, not at the pre-dock yaw.
        cameraYawGap: Math.abs(Math.atan2(Math.sin(yawGap), Math.cos(yawGap))),
      };
      return { approach, docked, released };
    });

    expect(r.approach).toBe('hello-world');
    expect(r.docked.state).toBe('docked');
    expect(Math.abs(r.docked.y - 0.79)).toBeLessThan(0.01);
    expect(r.docked.visible).toBe(false);
    expect(r.released.state).toBe('free');
    expect(Math.abs(r.released.y - 0.79)).toBeLessThan(0.01);
    expect(r.released.visible).toBe(true);
    expect(r.released.candidate).toBe('hello-world');
    expect(r.released.cameraYawGap).toBeLessThan(1e-6);
  });

  /**
   * Candidacy compared the capsule centre (0.79 m up) with the deck exhibits'
   * floor height (3.0) against a 2.5 m tolerance, so the Music Box captured a
   * visitor on the hall floor beneath the deck.
   */
  test('a deck exhibit is not a candidate from the hall floor beneath it', async () => {
    const r = await page.evaluate(() => {
      const m = window.__museum;
      const V = m.character.position.constructor;
      const tick = (n) => { for (let i = 0; i < n; i += 1) m.loop.advance(1 / 60); };

      m.character.placeOnFloor(new V(87.75, 0, -21), 0);
      tick(10);
      const below = { y: m.character.position.y, candidate: m.interaction.candidate?.id ?? null };

      m.character.placeOnFloor(new V(87.75, 3, -21), 0);
      tick(10);
      const above = { y: m.character.position.y, candidate: m.interaction.candidate?.id ?? null };
      return { below, above };
    });

    expect(Math.abs(r.below.y - 0.79)).toBeLessThan(0.02);
    expect(r.below.candidate).toBeNull();
    expect(Math.abs(r.above.y - 3.79)).toBeLessThan(0.02);
    expect(r.above.candidate).toBe('music-box');
  });

  /**
   * None of the thirteen alcoves had a floor, visual or collider: a visitor
   * who walked past an exhibit into its alcove fell out of the building.
   * Deep in Foundations' north alcove, behind the parser's apparatus (its
   * bounds reach z -24.06; z -24.8 keeps the capsule 0.42 m clear of them once
   * presenters tag their footprints).
   */
  test('an alcove has a floor to stand on', async () => {
    const y = await page.evaluate(() => {
      const m = window.__museum;
      const V = m.character.position.constructor;
      m.character.placeOnFloor(new V(1.4, 0, -24.8), 0);
      for (let i = 0; i < 120; i += 1) m.loop.advance(1 / 60);
      return m.character.position.y;
    });
    expect(Math.abs(y - 0.79)).toBeLessThan(0.01);
  });

  /**
   * The five south alcoves (turned pi) had their back-wall collider placed
   * without the turn, across the alcove's *mouth*: an invisible wall at z
   * -9.125 in Algorithms, and no collider at the real back wall (-7.525).
   * Filtered to WORLD (the camera's query), so the briefing lectern this ray
   * passes through on its way in, a PROP, is not what it finds.
   */
  test('a ray into a south alcove reaches its real back wall', async () => {
    const z = await page.evaluate((cameraQuery) => {
      const m = window.__museum;
      const ex = m.registry.get('game-2048');
      const hit = m.physics.raycast(
        { x: ex.position.x + 0.9, y: 1, z: -12 }, { x: 0, y: 0, z: 1 }, 10, null, cameraQuery,
      );
      return hit ? hit.point.z : null;
    }, CAMERA_QUERY);
    expect(z).not.toBeNull();
    expect(Math.abs(z - -7.525)).toBeLessThan(0.02);
  });

  /**
   * The body faces where it walks. The GLB is authored facing +Z and the
   * movement basis is -Z forward, so it walked backwards at every heading
   * until the model was turned pi inside its group. Read from the feet, which
   * way the toes point from the ankles, not the group's yaw (which was
   * "right" all along).
   */
  test('the body faces east walking east and west walking west', async () => {
    const r = await page.evaluate(() => {
      const m = window.__museum;
      const V = m.character.position.constructor;
      const tick = (n) => { for (let i = 0; i < n; i += 1) m.loop.advance(1 / 60); };
      const hold = (code, k, n) => {
        document.dispatchEvent(new KeyboardEvent('keydown', { code, key: k, bubbles: true }));
        tick(n);
        document.dispatchEvent(new KeyboardEvent('keyup', { code, key: k, bubbles: true }));
      };
      // Toes ahead of ankles, both feet averaged: 6 to 12 cm through the
      // stride (tests/presenters/CharacterRender.test.js), as far negative
      // facing backwards.
      const headLead = () => {
        const x = (name) => {
          const bone = m.character.model.getObjectByName(name);
          bone.updateWorldMatrix(true, false);
          return bone.getWorldPosition(new V()).x;
        };
        return (x('DEF-toeL') + x('DEF-toeR') - x('DEF-footL') - x('DEF-footR')) / 2;
      };

      m.cameraRig.yaw = 0; // D is camera-right: +x
      m.character.placeOnFloor(new V(0, 0, 4), 0);
      tick(5);
      hold('KeyD', 'd', 60);
      const east = headLead();
      hold('KeyA', 'a', 60);
      const west = headLead();
      return { east, west };
    });
    expect(r.east).toBeGreaterThan(0.03);
    expect(r.west).toBeLessThan(-0.03);
  });

  /**
   * Backed against the atrium's south wall (inner face z 8.825), the old rig's
   * 1.1 m minimum put the camera at z 9.073 for a body at 8.0, inside the
   * wall, and outside the building beyond that. Now the camera's 0.2 m sphere
   * stops at the wall (centre at most 8.625 plus 0.01 of tolerance), and this
   * close the body is hidden. Hiding happens in the draw path, which is
   * detached here, so this test calls it once, as main.js does each frame.
   */
  test('the camera stays inside the south wall, and hides the body when pressed against it', async () => {
    const r = await page.evaluate(() => {
      const m = window.__museum;
      const V = m.character.position.constructor;
      m.character.placeOnFloor(new V(0, 0, 8.4), 0);
      m.cameraRig.yaw = 0; // behind the body is +z, into the wall
      for (let i = 0; i < 60; i += 1) m.loop.advance(1 / 60);
      m.cameraRig.render(1);
      m.character.render(1, 1 / 60, { cameraTooClose: m.cameraRig.tooClose });
      const out = {
        z: m.engine.camera.position.z,
        arm: m.cameraRig.debug.arm,
        tooClose: m.cameraRig.debug.tooClose,
        modelVisible: m.character.model.visible,
      };
      // Leave the body visible for the phases after this one (rendering is detached).
      m.character.setHidden('camera', false);
      return out;
    });
    expect(r.z).toBeLessThanOrEqual(8.635);
    expect(r.arm).toBeLessThan(0.75);
    expect(r.tooClose).toBe(true);
    expect(r.modelVisible).toBe(false);
  });

  /**
   * Rooms had no ceiling colliders, so at maximum pitch the camera rose
   * through Foundations' 6.2 m ceiling (y 6.87). Pitch and zoom are the
   * visitor's and are kept; the ceiling takes arm.
   */
  test('the camera stays under a ceiling at maximum pitch and zoom', async () => {
    const r = await page.evaluate(() => {
      const m = window.__museum;
      const V = m.character.position.constructor;
      m.character.placeOnFloor(new V(0, 0, -14), 0);
      m.cameraRig.pitch = 1.15;
      m.cameraRig.distance = 9;
      for (let i = 0; i < 120; i += 1) m.loop.advance(1 / 60);
      const out = { y: m.engine.camera.position.y, pitch: m.cameraRig.pitch, distance: m.cameraRig.distance };
      m.cameraRig.pitch = 0.22;
      m.cameraRig.distance = 5.4;
      return out;
    });
    expect(r.y).toBeLessThanOrEqual(6.01);
    expect(r.pitch).toBeCloseTo(1.15, 6);
    expect(r.distance).toBeCloseTo(9, 6);
  });

  /**
   * Interpolation, with the draw path attached: at 144 Hz the simulation
   * steps at 60, and showing each step as it landed held 58% of frames on a
   * repeat of the last. Drawn between steps, every frame moves, and evenly.
   * The handler is main.js's onRender minus the GPU frame (which costs about
   * a third of a second here, under software rasterization, and draws nothing
   * this measures).
   */
  test('walking draws the body moving on every 144 Hz frame, evenly', async () => {
    const r = await page.evaluate(() => {
      const m = window.__museum;
      const V = m.character.position.constructor;
      const off = m.loop.onRender.on(({ dt, alpha }) => {
        m.cameraRig.render(alpha);
        m.character.render(alpha, dt, { cameraTooClose: m.cameraRig.tooClose });
      });
      m.cameraRig.yaw = 0;
      m.character.placeOnFloor(new V(0, 0, 6), 0);
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true }));
      // Up to walking speed first: a body still accelerating moves less each
      // frame than the one before, which is not unevenness.
      for (let i = 0; i < 60; i += 1) m.loop.advance(1 / 60);
      const drawn = [];
      for (let i = 0; i < 40; i += 1) {
        m.loop.advance(1 / 144);
        const p = m.character.object3D.position;
        drawn.push({ x: p.x, z: p.z });
      }
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', key: 'w', bubbles: true }));
      off();
      const deltas = drawn.slice(1).map((p, i) => Math.hypot(p.x - drawn[i].x, p.z - drawn[i].z));
      return { min: Math.min(...deltas), max: Math.max(...deltas) };
    });
    expect(r.min).toBeGreaterThan(0);
    expect(r.max / r.min).toBeLessThan(1.8);
  });

  /**
   * No operate or dock point inside anything solid. The controller never
   * depenetrates, so a visitor stood inside an exhibit's collider by engaging
   * would stay there, and Safety would record it.
   *
   * DEPENDS ON WAVE 2: the first assertion holds only once every presenter
   * tags its apparatus (`userData.footprint = true` on its plinth, table or
   * console body; Exhibit.footprints). Until then each exhibit's footprints
   * are its lecterns alone, every id is listed, and this test fails by
   * design. The second assertion already holds for the lecterns.
   */
  test('every exhibit declares its apparatus footprint, and nothing is put inside one', async () => {
    const r = await page.evaluate(() => {
      const m = window.__museum;
      return {
        untagged: m.registry.all.filter((e) => !e.footprints().some((f) => !f.prop)).map((e) => e.id),
        violations: m.registry.all.flatMap((e) => e.footprintClearance()),
      };
    });
    expect(r.violations).toEqual([]);
    expect(r.untagged).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Rendering stability: one boot, rendering left attached, because what these
// assert (render-target sizes, the lights three collects, compiled programs)
// only exists once frames are drawn. Each crossing below is driven with
// loop.advance and then drawn explicitly with engine.render(), so the result
// does not depend on how often this headless preview gets an animation frame.
// ---------------------------------------------------------------------------

test.describe.serial('rendering stability (shared boot)', () => {
  // These tests draw real frames on purpose, and under the CI sandbox's software
  // rasterizer a frame of the merged, AO-mapped rooms costs about a third of a
  // second. The doorway crossing alone measured 3.2 min, against the suite's 180 s
  // default, so it timed out and took the two tests queued behind it with it. The
  // budget is sized for that cost, not padded to hide a hang: every loop in the
  // group is capped, so a real stall still fails, just later.
  test.describe.configure({ timeout: 600_000 });

  let page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await page.goto('/museum.html');
    await ready(page);
  });

  test.afterAll(async () => {
    await page.close();
  });

  /** Every SpotLight three would collect this frame, split by whether it is a pool slot. */
  const spotCensus = () => page.evaluate(() => {
    const m = window.__museum;
    let pool = 0;
    let stray = 0;
    m.engine.scene.traverseVisible((o) => {
      if (o.isSpotLight) { if (o.parent?.name === 'spotPool') pool += 1; else stray += 1; }
    });
    return { pool, stray, poolSize: m.quality.settings.spotPoolSize, sector: m.museum.activeSectorId };
  });

  /** Foundations (x 7, z -16) east through the doorway at x 9 into Algorithms, as the wings test walks it. */
  const crossIntoAlgorithms = () => page.evaluate(() => {
    const m = window.__museum;
    const V = m.character.position.constructor;
    m.character.teleport(new V(7, 1.4, -16));
    for (let i = 0; i < 5; i += 1) m.loop.advance(1 / 60);
    m.engine.render();
    const before = m.museum.activeSectorId;
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', key: 'd', bubbles: true }));
    for (let i = 0; i < 180; i += 1) {
      m.loop.advance(1 / 60);
      // Draw along the way, so every room that comes into view is compiled for
      // if it is ever going to be.
      if (i % 30 === 0) m.engine.render();
    }
    document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyD', key: 'd', bubbles: true }));
    m.engine.render();
    return { before, after: m.museum.activeSectorId };
  });

  test('the composer renders at exactly the canvas resolution', async () => {
    // The composer used to keep its construction-time ratio of 1, so a HiDPI
    // canvas showed a stretched 1x render. Its targets are now sized from the
    // drawing buffer, so they match the canvas to the pixel on every tier.
    for (const tier of ['low', 'medium', 'high']) {
      const sizes = await page.evaluate((t) => {
        const m = window.__museum;
        m.setQualityChoice(t);
        const r = m.engine.renderer;
        const c = m.engine.composer;
        return {
          canvas: [r.domElement.width, r.domElement.height],
          read: [c.readBuffer.width, c.readBuffer.height],
          write: [c.writeBuffer.width, c.writeBuffer.height],
        };
      }, tier);
      expect(sizes.read, tier).toEqual(sizes.canvas);
      expect(sizes.write, tier).toEqual(sizes.canvas);
    }
  });

  test('crossing a doorway compiles no new program', async () => {
    // Pinned so AdaptiveQuality cannot change the tier mid-test. If the tier was
    // not MEDIUM (the test above leaves it at HIGH), the boot prewarm compiled
    // another tier's programs, and the change back to MEDIUM compiles MEDIUM's
    // for every room by itself (Engine.recompile): this test used to have to
    // prewarm again here. What is under test is that a crossing changes nothing
    // a program is keyed on, the light count above all. Runs before the spot
    // test below, whose crossing would otherwise have compiled Algorithms
    // already.
    const tierBefore = await page.evaluate(() => window.__museum.quality.tier);
    await page.evaluate(() => window.__museum.setQualityChoice('medium'));
    const start = await page.evaluate(() => {
      const m = window.__museum;
      const V = m.character.position.constructor;
      m.character.teleport(new V(7, 1.4, -16));
      for (let i = 0; i < 40; i += 1) m.loop.advance(1 / 60);
      m.engine.render();
      return { programs: m.engine.renderer.info.programs.length, sector: m.museum.activeSectorId };
    });
    expect(start.sector, `from ${tierBefore}`).toBe('foundations');

    const crossing = await crossIntoAlgorithms();
    expect(crossing.after).toBe('algorithms');
    const programs = await page.evaluate(() => window.__museum.engine.renderer.info.programs.length);
    expect(programs, `from ${tierBefore}`).toBe(start.programs);
  });

  test('the spot pool holds the light count constant across a doorway', async () => {
    await page.evaluate(() => window.__museum.setQualityChoice('medium'));
    await page.evaluate(() => {
      const m = window.__museum;
      const V = m.character.position.constructor;
      m.character.teleport(new V(7, 1.4, -16));
      for (let i = 0; i < 40; i += 1) m.loop.advance(1 / 60);
      m.engine.render();
    });
    const before = await spotCensus();
    expect(before.sector).toBe('foundations');
    expect(before.pool).toBe(before.poolSize);
    expect(before.stray).toBe(0);

    const crossing = await crossIntoAlgorithms();
    expect(crossing).toEqual({ before: 'foundations', after: 'algorithms' });
    const after = await spotCensus();
    expect(after.pool).toBe(after.poolSize);
    expect(after.stray).toBe(0);
  });

  test('a tier change compiles every room for the new tier, so no room compiles on its first visit after it', async () => {
    // The boot prewarm compiles for the boot tier. A change resizes the spot
    // pool (4 / 6 / 8, in every lit program's key), and HIGH adds GTAO's normal
    // pass: measured from a MEDIUM boot, setTier('high') then compiled 2 programs
    // on the first visit to Data Structures and 4 on Software Architecture's,
    // and setTier('low') 2 at each. Each tier here is set the way a promotion or
    // a demotion sets it, from MEDIUM (where the test above leaves the museum),
    // with AdaptiveQuality pinned so it cannot change it again mid-tour.
    for (const tier of ['high', 'low']) {
      const tour = await page.evaluate((t) => {
        const m = window.__museum;
        const V = m.character.position.constructor;
        // The camera snaps to a teleport in the fixed step; the second frame
        // after it is drawn from there, the third makes sure.
        const drawAt = (x, z) => {
          m.character.teleport(new V(x, 1.4, z));
          for (let i = 0; i < 3; i += 1) m.loop.advance(1 / 60);
        };
        m.setQualityChoice('medium');
        drawAt(0, 6);
        m.adaptiveQuality.pin(t);
        m.quality.setTier(t);
        // The tier's own post passes and shadow variants compile on its first
        // frames, wherever they are drawn; that is the change, not a doorway.
        drawAt(0, 6);
        const start = m.engine.renderer.info.programs.length;
        const rooms = {};
        for (const [id, sector] of m.museum.sectors) {
          const { min, max } = sector.bounds;
          drawAt((min.x + max.x) / 2, (min.z + max.z) / 2);
          rooms[id] = m.engine.renderer.info.programs.length;
        }
        return { start, rooms, tier: m.quality.tier };
      }, tier);
      expect(tour.tier).toBe(tier);
      expect(Object.keys(tour.rooms).length).toBeGreaterThanOrEqual(10);
      for (const [room, programs] of Object.entries(tour.rooms)) {
        expect(programs, `${tier}: first visit to ${room}`).toBe(tour.start);
      }
    }
    await page.evaluate(() => window.__museum.setQualityChoice('medium'));
  });
});

// ---------------------------------------------------------------------------
// App shell. Each of these boots its own page, because what they test is the
// boot itself.
// ---------------------------------------------------------------------------

/**
 * The canonical deploy is GitHub Pages at `/computation-museum/`, one directory
 * below the origin, and every other test here runs at the origin root, where a
 * root-absolute asset path and a base-relative one fetch the same file. So this
 * test serves the same build one directory down: requests under the sub-path are
 * rewritten onto the one preview server, and anything outside it gets the 404
 * Pages would give it. Recording the paths, and racing readiness against the
 * first stray request, makes the failure name the offending file at once rather
 * than surfacing 45 s later as a readiness timeout.
 *
 * `/favicon.ico` is exempt: it is the browser's own probe for a tab icon, made
 * whatever the page asks for, and it cannot stop the museum opening.
 */
test('boots when deployed under a sub-path', async ({ page }) => {
  const BASE = '/computation-museum/';
  const outside = [];
  let reportOutside;
  const sawOutside = new Promise((resolve) => { reportOutside = resolve; });

  await page.route('http://localhost:4173/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/favicon.ico') return route.fulfill({ status: 404, body: '' });
    if (!url.pathname.startsWith(BASE)) {
      outside.push(url.pathname);
      reportOutside();
      return route.fulfill({ status: 404, body: 'outside the deployed base' });
    }
    const atRoot = `${url.origin}/${url.pathname.slice(BASE.length)}${url.search}`;
    return route.fulfill({ response: await route.fetch({ url: atRoot }) });
  });

  await page.goto(`${BASE}museum.html`);
  const booted = ready(page);
  booted.catch(() => {}); // awaited below; this only keeps an early exit from leaving it unhandled
  await Promise.race([booted, sawOutside]);
  expect(outside, 'requests that escaped the deployed base').toEqual([]);
  await booted;

  // Late, lazy fetches (glyph work, anything loaded on first frame) get the same
  // scrutiny as boot-time ones.
  await page.waitForTimeout(2000);
  expect(outside, 'requests that escaped the deployed base after boot').toEqual([]);
  const fonts = await page.evaluate(() => performance.getEntriesByType('resource')
    .map((e) => new URL(e.name).pathname).filter((p) => /\/fonts\//.test(p)));
  expect(fonts.length).toBeGreaterThan(0);
  for (const p of fonts) expect(p.startsWith(BASE), p).toBe(true);
});

/**
 * The size gate stops the running museum rather than rendering it at full cost
 * behind an opaque notice, and the same resize that clears it starts it again.
 * 844x390 is a phone in landscape: wide enough for the old width-only gate, too
 * short to read (an 8.9 px body cap against an 11 px floor).
 */
test('the size gate pauses the running museum and resumes it', async ({ page }) => {
  await page.goto('/museum.html');
  await ready(page);

  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('#too-narrow[data-visible="true"][data-reason="size"]')).toBeVisible();
  await page.waitForFunction(() => window.__museum.lifecycle.paused.includes('gate'));
  const frozen = await page.evaluate(() => window.__museum.loop.frame);
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => window.__museum.loop.frame), 'no frames while gated').toBe(frozen);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('#too-narrow')).toHaveAttribute('data-visible', 'false');
  await page.waitForFunction((f) => window.__museum.loop.frame > f, frozen);
  expect(await page.evaluate(() => window.__museum.lifecycle.paused)).toEqual([]);
});

/**
 * Gated before boot, the page downloads only the gate and the site's own small text
 * font (`site/fonts`): none of the museum's fonts, no model, and
 * none of the chunks that hold three.js, Rapier, troika or the wings. Clearing
 * the gate then boots normally.
 */
test('a window that is too small is gated before the museum downloads', async ({ page }) => {
  const heavy = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (/^\/(fonts|models)\/|\/assets\/(three|rapier|text|Bootstrap|WingLoader)-/.test(path)) heavy.push(path);
  });

  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/museum.html');
  await expect(page.locator('#too-narrow[data-visible="true"][data-reason="size"]')).toBeVisible();
  await expect(page.locator('#too-narrow [data-min-size]')).toHaveText('691 × 481');
  await page.waitForTimeout(3000);
  expect(await page.evaluate(() => window.__museum === undefined)).toBe(true);
  expect(heavy, 'heavy requests made while gated').toEqual([]);

  await page.setViewportSize({ width: 1440, height: 900 });
  await ready(page);
  await expect(page.locator('#too-narrow')).toHaveAttribute('data-visible', 'false');
});

/**
 * A boot that throws used to leave the bar frozen with the reason only in the
 * console. A missing font is the likeliest real failure (a broken deploy), so it
 * is the one simulated here: the card names it, takes focus on Reload, and the
 * rejection is caught rather than left unhandled.
 */
test('a font that fails to load shows the error card, with Reload focused', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.route('**/fonts/Inter-Regular.ttf', (route) => route.fulfill({ status: 404, body: '' }));

  await page.goto('/museum.html');
  const card = page.locator('.loader-fail');
  await expect(card).toBeVisible({ timeout: 45_000 });
  await expect(card).toContainText("The museum couldn't open");
  await expect(card).toContainText("didn't arrive");
  await expect(card).toHaveAttribute('data-kind', 'asset');
  await expect(page.locator('.loader-detail')).toContainText('returned 404');
  await expect(page.locator('#loader')).toHaveAttribute('role', 'alert');
  await expect(page.locator('.loader-reload')).toBeFocused();
  expect(pageErrors, 'the failure is caught, not an unhandled rejection').toEqual([]);
  expect(await page.evaluate(() => window.__museum === undefined)).toBe(true);
});

/** Without WebGL 2 the visitor is told so before anything heavy is fetched. */
test('a browser without WebGL 2 gets the WebGL card and no download', async ({ page }) => {
  const heavy = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (/^\/(fonts|models)\/|\/assets\/(three|rapier|text|Bootstrap|WingLoader)-/.test(path)) heavy.push(path);
  });
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function getContext(type, ...rest) {
      return type === 'webgl2' ? null : original.call(this, type, ...rest);
    };
  });

  await page.goto('/museum.html');
  const card = page.locator('.loader-fail[data-kind="webgl"]');
  await expect(card).toBeVisible();
  await expect(card).toContainText('WebGL 2');
  await expect(page.locator('.loader-reload')).toBeFocused();
  expect(heavy).toEqual([]);
});

/**
 * Entering the back/forward cache pauses the museum instead of tearing it down,
 * and coming back resumes it. Playwright cannot be relied on to put a page in the
 * real cache, so the two lifecycle events are dispatched directly: what is under
 * test is main.js's handling of `persisted`, which before this tore everything
 * down and left Back on a blank page.
 */
test('a page entering the back/forward cache pauses, and resumes on return', async ({ page }) => {
  await page.goto('/museum.html');
  await ready(page);

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  expect(await page.evaluate(() => window.__museum.lifecycle.paused)).toEqual(['bfcache']);
  const frozen = await page.evaluate(() => window.__museum.loop.frame);
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => window.__museum.loop.frame)).toBe(frozen);
  // Not torn down: the canvas and its context are still there to come back to.
  expect(await page.evaluate(() => window.__museum.engine.renderer.getContext().isContextLost())).toBe(false);
  await expect(page.locator('canvas')).toHaveCount(1);

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await page.waitForFunction((f) => window.__museum.loop.frame > f, frozen);
  expect(await page.evaluate(() => window.__museum.lifecycle.paused)).toEqual([]);
});

// ---------------------------------------------------------------------------
// Sound and the pause menu. Each boots its own page: the first is about what
// happens before and after the page's first gesture, and across a reload.
// ---------------------------------------------------------------------------

/**
 * No audio before a real gesture, then the bed streams from this origin, and a mute
 * survives a reload. A `dispatchEvent` keydown is untrusted, so it must not unlock;
 * Playwright's keyboard is trusted input and counts as user activation. After the
 * reload the visitor is muted, so a gesture builds the context but fetches nothing,
 * and unmuting is what starts the first request.
 */
test('audio unlocks only on a real gesture, streams same-origin music, and mute persists', async ({ page }) => {
  const FIRST_PIECE = /\/audio\/morning-hall\.(ogg|m4a)$/;
  await page.goto('/museum.html');
  await ready(page);
  expect(await page.evaluate(() => window.__museum.audio.context)).toBeNull();

  await page.evaluate(() => document.dispatchEvent(
    new KeyboardEvent('keydown', { code: 'KeyQ', key: 'q', bubbles: true }),
  ));
  expect(await page.evaluate(() => window.__museum.audio.state.unlocked), 'a synthetic key unlocked audio').toBe(false);

  const first = page.waitForRequest(FIRST_PIECE);
  await page.keyboard.press('KeyQ');
  const request = await first;
  expect(new URL(request.url()).host).toBe('localhost:4173');
  await page.waitForFunction(() => window.__museum.audio.state.contextState === 'running');
  expect(await page.evaluate(() => window.__museum.audio.state.channels.main.playing)).toBe(true);
  expect(await page.evaluate(() => window.__museum.audio.state.channels.main.track)).toBe('morning-hall');

  await page.keyboard.press('KeyM');
  expect(await page.evaluate(() => window.__museum.audio.settings.muted)).toBe(true);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('museum.audio.v1')).muted)).toBe(true);
  await expect(page.locator('#sound-toggle')).toHaveAttribute('aria-pressed', 'true');

  await page.reload();
  await ready(page);
  expect(await page.evaluate(() => window.__museum.audio.settings.muted)).toBe(true);
  await expect(page.locator('#sound-toggle')).toHaveAttribute('aria-pressed', 'true');

  const music = [];
  page.on('request', (r) => { if (/\/audio\//.test(r.url())) music.push(r.url()); });
  await page.keyboard.press('KeyQ');
  await page.waitForFunction(() => window.__museum.audio.state.unlocked);
  await page.waitForTimeout(1500);
  expect(music, 'music fetched while muted').toEqual([]);

  const unmuted = page.waitForRequest(FIRST_PIECE);
  await page.keyboard.press('KeyM');
  await unmuted;
  expect(await page.evaluate(() => window.__museum.audio.settings.muted)).toBe(false);
  await expect(page.locator('#sound-toggle')).toHaveAttribute('aria-pressed', 'false');
});

/**
 * The pause menu with no pointer at all: Escape opens it with focus on Resume, Space
 * ticks a checkbox and the arrows move a slider (Input no longer cancels those keys
 * in the menu), Tab cannot leave the dialog, and Escape closes it again.
 */
test('pause menu is keyboard-operable', async ({ page }) => {
  await page.goto('/museum.html');
  await ready(page);

  await page.keyboard.press('Escape');
  await expect(page.locator('#pause.open')).toBeVisible();
  await expect(page.locator('#pause')).toHaveAttribute('role', 'dialog');
  await expect(page.locator('#pause')).toHaveAttribute('aria-modal', 'true');
  await expect(page.locator('#pause .pause-close')).toBeFocused();

  await page.locator('#pause-reduced').focus();
  await page.keyboard.press('Space');
  expect(await page.evaluate(() => window.__museum.motion.reduced)).toBe(true);

  await page.locator('#vol-music').focus();
  await page.keyboard.press('ArrowLeft');
  expect(await page.evaluate(() => window.__museum.audio.settings.volumes.music)).toBe(0.75);

  for (let i = 0; i < 30; i += 1) await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.querySelector('#pause').contains(document.activeElement)),
    'Tab left the dialog').toBe(true);

  await page.keyboard.press('Escape');
  await expect(page.locator('#pause')).not.toHaveClass(/open/);
  await page.waitForFunction(() => window.__museum.input.focus === 'world');
});

/**
 * Keyboard only, in the world. One Tab lands on the corner sound button, the one
 * control focusable during the walk, and Input used to leave a focused button every
 * key: W, the arrows and E went dead, and the pause menu's Resume hands focus back
 * to the button. It owns only Space and Enter now, and pressing it gives focus back,
 * so Space jumps again.
 */
test('a Tab onto the sound button leaves the walk to the keyboard, and the jump once it is pressed', async ({ page }) => {
  await page.goto('/museum.html');
  await ready(page);
  await detachRendering(page);
  const spawn = await page.evaluate(() => ({ ...window.__museum.character.position }));
  /** Held W, from the spawn point, for 1.2 s of driven steps: metres moved. */
  const walk = async () => {
    await page.evaluate((p) => {
      const m = window.__museum;
      m.character.teleport(new (m.character.position.constructor)(p.x, p.y, p.z));
      for (let i = 0; i < 5; i += 1) m.loop.advance(1 / 60);
    }, spawn);
    await page.keyboard.down('KeyW');
    const moved = await page.evaluate((p) => {
      const m = window.__museum;
      for (let i = 0; i < 72; i += 1) m.loop.advance(1 / 60);
      return Math.hypot(m.character.position.x - p.x, m.character.position.z - p.z);
    }, spawn);
    await page.keyboard.up('KeyW');
    return moved;
  };

  await page.keyboard.press('Tab');
  await expect(page.locator('#sound-toggle')).toBeFocused();
  expect(await walk(), 'W with the sound button focused').toBeGreaterThan(0.5);

  await page.keyboard.press('Escape');
  await expect(page.locator('#pause.open')).toBeVisible();
  await page.keyboard.press('Enter'); // Resume
  await expect(page.locator('#pause')).not.toHaveClass(/open/);
  await expect(page.locator('#sound-toggle')).toBeFocused();
  expect(await walk(), 'W after Resume handed focus back').toBeGreaterThan(0.5);

  // Space presses the focused button, and the press lets go of focus.
  const muted = await page.evaluate(() => window.__museum.audio.settings.muted);
  await page.keyboard.press('Space');
  expect(await page.evaluate(() => window.__museum.audio.settings.muted)).toBe(!muted);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

  // So the next Space is a jump.
  await page.evaluate(() => { for (let i = 0; i < 30; i += 1) window.__museum.loop.advance(1 / 60); });
  const y0 = await page.evaluate(() => window.__museum.character.position.y);
  await page.keyboard.press('Space');
  const peak = await page.evaluate(() => {
    const m = window.__museum;
    let top = -Infinity;
    for (let i = 0; i < 30; i += 1) { m.loop.advance(1 / 60); top = Math.max(top, m.character.position.y); }
    return top;
  });
  expect(peak - y0, 'Space jumped').toBeGreaterThan(0.1);
});

/**
 * The backdrop resumes only on a press that went down and came up on it. A click
 * goes to the nearest element both ends of a press share, so dragging off a Display
 * button onto the backdrop, the usual way to cancel a press, used to click #pause
 * itself and close the menu.
 */
test('dragging off a pause-menu button onto the backdrop cancels the press and keeps the menu', async ({ page }) => {
  await page.goto('/museum.html');
  await ready(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause.open')).toBeVisible();
  const tier = await page.evaluate(() => window.__museum.quality.tier);

  const low = await page.locator('#pause [data-quality="low"]').boundingBox();
  const panel = await page.locator('#pause .pause-panel').boundingBox();
  await page.mouse.move(low.x + low.width / 2, low.y + low.height / 2);
  await page.mouse.down();
  await page.mouse.move(panel.x - 40, low.y + low.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('#pause')).toHaveClass(/open/);
  expect(await page.evaluate(() => window.__museum.quality.tier)).toBe(tier);

  // A real click on the backdrop still resumes.
  await page.mouse.click(panel.x - 40, panel.y + 20);
  await expect(page.locator('#pause')).not.toHaveClass(/open/);
});

/**
 * A phone on its side, by touch alone: the stick walks, a drag turns, and an exhibit's
 * own console supplies the buttons. Held upright it is asked to turn, and turning lets
 * it in without a reload.
 */
test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('turns on its side, walks, looks and plays by touch', async ({ page }) => {
    await page.goto('/museum.html');
    await expect(page.locator('#too-narrow[data-visible="true"][data-reason="turn"]')).toBeVisible();
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => window.__museum?.touch, null, { timeout: 120_000 });

    const cdp = await page.context().newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] });
    const at = () => page.evaluate(() => {
      const { character, cameraRig } = window.__museum;
      return { z: character.position.z, yaw: cameraRig.yaw };
    });
    const stick = await page.locator('.touch-stick').boundingBox();
    const [x, y] = [stick.x + stick.width / 2, stick.y + stick.height / 2];
    const before = await at();
    await touch('touchStart', x, y);
    await touch('touchMove', x, y - 46);
    await expect.poll(async () => (await at()).z).toBeLessThan(before.z - 0.5);
    await touch('touchEnd');
    await touch('touchStart', 500, 150);
    await touch('touchMove', 420, 150);
    await touch('touchEnd');
    await expect.poll(async () => (await at()).yaw).toBeGreaterThan(before.yaw + 0.2);

    await page.evaluate(() => {
      const { interaction, registry } = window.__museum;
      interaction.jumpTo(registry.all.find((e) => e.id === 'spell-checker'));
    });
    await page.locator('.touch-use').tap();
    await page.waitForFunction(() => window.__museum.interaction.state === 'docked');
    await page.locator('#touch input').fill('cat');
    await page.locator('.touch-keys button', { hasText: 'Check' }).tap();
    await expect.poll(() => page.evaluate(() => window.__museum.interaction.engaged.core.state.word)).toBe('cat');
    await expect(page.locator('#hint')).toBeHidden();
    await page.locator('.touch-back').tap();
    await expect(page.locator('.touch-stick')).toBeVisible();
  });
});
