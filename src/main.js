import { FOCUS } from './core/Input.js';
import { Loader, BootError, hasWebGL2 } from './ui/Loader.js';
import { shellGate, wantsTouch } from './core/ShellGate.js';
import { MIN_VIEWPORT_WIDTH, MIN_VIEWPORT_HEIGHT } from './core/DockFraming.js';

/**
 * Entry point, in three phases: the gate, the boot, and the running museum.
 *
 * Only the modules above are imported statically, and none of them pulls in
 * three.js, Rapier or troika. Everything heavy arrives through the dynamic imports
 * inside the boot, after the gate has passed, so a phone that is about to be told
 * it cannot run the museum downloads about 18 kB of script (three chunks, 7 kB
 * gzipped, measured on the production build) rather than about 3.4 MB.
 */

const container = document.getElementById('app');
const notice = document.getElementById('too-narrow');
// Created before anything can fail, so the catch around boot always has a card to
// show instead of a bar frozen at whatever it had reached.
const loader = new Loader(container);

// ---------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------

/**
 * Below 691 x 481 CSS px the exhibits cannot be read at any camera distance, so the
 * museum says so instead of rendering something unusable; a phone gets a smaller limit,
 * and is asked to turn on its side. See core/ShellGate.js for the reasons and
 * core/DockFraming.js for the derivation of the size.
 *
 * Kept live rather than checked once: rotating a tablet or resizing a window
 * resolves it without a reload. The same listeners serve the whole life of the
 * page. Before boot, clearing the gate is what lets boot start. After boot, the
 * gate pauses the museum and clearing it resumes it, because rendering at full
 * cost behind an opaque notice only drains a battery.
 */
const touch = wantsTouch({
  coarsePointer: window.matchMedia?.('(pointer: coarse)').matches,
  maxTouchPoints: navigator.maxTouchPoints ?? 0,
});
if (touch) document.documentElement.dataset.touch = 'true';
const minSize = notice?.querySelector('[data-min-size]');
if (minSize) minSize.textContent = `${MIN_VIEWPORT_WIDTH} × ${MIN_VIEWPORT_HEIGHT}`;

/** Re-evaluates the gate, shows or hides the notice to match, and returns the reason. */
function gate() {
  const reason = shellGate({ width: window.innerWidth, height: window.innerHeight, touch });
  if (notice) {
    notice.dataset.visible = reason ? 'true' : 'false';
    if (reason) notice.dataset.reason = reason;
  }
  return reason;
}

/** What a change in the gate should do, which depends on the phase. Null during boot. */
let onGateChange = null;
const recheckGate = () => {
  const reason = gate();
  onGateChange?.(reason);
};
window.addEventListener('resize', recheckGate);
const unwatchGate = () => window.removeEventListener('resize', recheckGate);

if (gate()) {
  await new Promise((resolve) => {
    onGateChange = (reason) => {
      if (reason) return;
      onGateChange = null;
      resolve();
    };
  });
}

// ---------------------------------------------------------------------------
// The boot
// ---------------------------------------------------------------------------

/**
 * Resolves on a fresh task, so the browser can paint the loader between two long
 * stretches of synchronous work. A MessageChannel message rather than
 * `setTimeout(0)`: Chrome batches a background tab's timers to about once a
 * second, which would add seconds to a boot started in a background tab, and
 * messages are not batched.
 */
const yieldToBrowser = () => new Promise((resolve) => {
  if (typeof MessageChannel !== 'function') {
    setTimeout(resolve, 0);
    return;
  }
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    port1.close();
    resolve();
  };
  port2.postMessage(null);
});

try {
  // three.js r185 renders only through WebGL 2. Checking first turns "hardware
  // acceleration is off" into a sentence instead of a stack trace.
  if (!hasWebGL2()) throw new BootError('webgl', 'WebGL 2 is not available in this browser');

  const [{ bootstrap }, { createFixedStep }, { loadWings }, { Arrival, ARRIVAL_SECONDS }, { Guide }, { TouchControls }] = await Promise.all([
    import('./core/Bootstrap.js'),
    import('./core/Simulation.js'),
    import('./world/WingLoader.js'),
    import('./world/Arrival.js'),
    import('./ui/Guide.js'),
    import('./ui/TouchControls.js'),
  ]);

  const app = await bootstrap({ container, loader });

  await loadWings({
    museum: app.museum, rooms: app.rooms, materials: app.materials,
    registry: app.registry, ctx: app.ctx,
    onProgress: (fraction) => {
      loader.stage('wings', fraction);
      return yieldToBrowser();
    },
  });

  /**
   * Warm-up, behind the loader, before the first frame: move the exhibits' spots
   * into the fixed pool, then compile every program the visit can need with every
   * sector visible, so the first seconds after the loader fades do not stall on
   * shader compiles.
   *
   * Harvest first, and exactly once, because the light count is part of every lit
   * program's key: programs compiled with the exhibits' own spots still in their
   * sectors would be for a count the museum never renders again, and a second
   * harvest would find no spots left to move. The pool's count is constant while
   * walking, and a tier change compiles its own programs (see `run`), so after
   * this a doorway compiles nothing (see world/build/SpotPool.js and
   * Engine.prewarm). A prewarm that fails costs only that: programs compile on
   * first use, as they always did, so it warns rather than failing the boot.
   */
  loader.stage('warmup', 0);
  app.museum.harvestExhibitSpots();
  try {
    await app.engine.prewarm({
      before: () => app.museum.showAllForPrewarm(),
      after: () => app.museum.restoreVisibility(),
    });
  } catch (error) {
    console.warn('Shader prewarm failed; programs will compile on first use.', error);
  }
  loader.stage('warmup', 1);

  app.arrival = new Arrival(app);
  app.guide = new Guide({ container, app });
  if (touch) app.touch = new TouchControls({ container, app });
  run(app, createFixedStep);
  enter(app, ARRIVAL_SECONDS);
  loader.hide();
} catch (err) {
  console.error('[museum] boot failed:', err);
  loader.fail(err);
}

// ---------------------------------------------------------------------------
// The running museum
// ---------------------------------------------------------------------------

/**
 * Where the visitor starts, from the address: `#arrive` (the front page's way in)
 * comes down through the roof, `#<exhibit id>` (an exhibit page's) starts at that
 * exhibit, and anything else starts standing in the atrium.
 */
function enter(app, seconds) {
  const { arrival, guide, motion, registry, interaction, adaptiveQuality } = app;
  const place = window.location.hash.slice(1);
  const exhibit = registry.all.find((e) => e.id === place);
  if (exhibit) interaction.jumpTo(exhibit);
  if (place !== 'arrive' || motion.reduced) {
    guide.teach();
    return;
  }
  // So a reload, or coming back later, starts in the atrium instead of flying in again.
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  const skip = () => arrival.end();
  const root = document.documentElement;
  arrival.onEnd.once(() => {
    delete root.dataset.arriving;
    window.removeEventListener('keydown', skip);
    window.removeEventListener('pointerdown', skip);
    guide.teach();
  });
  window.addEventListener('keydown', skip);
  window.addEventListener('pointerdown', skip);
  root.dataset.arriving = 'true';
  // Every room is on screen for the first seconds, which is not what a visit costs.
  adaptiveQuality.suppress(seconds * 1000);
  arrival.start();
}

function run(app, createFixedStep) {
  app.loop.onFixed.on(createFixedStep({
    input: app.input, pauseMenu: app.pauseMenu, cameraRig: app.cameraRig,
    character: app.character, physics: app.physics, interaction: app.interaction,
    museum: app.museum, safety: app.safety,
  }));
  // Sound follows the step it was decided in: after the fixed step has resolved this
  // step's focus and sector, the bus moves its gains and the music plan to match.
  app.loop.onFixed.on(({ dt }) => app.audio.update(dt));

  // Draw between fixed steps: the camera and the character interpolate by
  // `alpha`, the character's pose advances by the frame's own `dt`, and the
  // body is hidden while the camera is pressed against it. Last thing before
  // drawing: the camera has its final pose for this frame, and that pose decides
  // which rooms two doorways away are in view.
  app.loop.onRender.on(({ dt, alpha }) => {
    app.cameraRig.render(alpha);
    app.character.render(alpha, dt, { cameraTooClose: app.cameraRig.tooClose });
    app.arrival.render(dt);
    app.museum.updatePortalVisibility(app.engine.camera);
    app.engine.render();
  });

  /**
   * One display frame. Named, so the lifecycle below can stop and restart it.
   *
   * Timed from the rAF timestamp three passes in, not from `performance.now()`
   * read on entry. The timestamp is the frame's vsync-aligned start; a clock read
   * at callback entry adds the scheduling jitter of whatever ran first, and the
   * accumulator sits right at the 16.667 ms step boundary, where that jitter flips
   * a 60 Hz display between zero and two fixed steps a frame. `last` is null after
   * every (re)start, so the first frame advances one nominal step instead of
   * however long the loop was stopped.
   *
   * Quality is decided from measured frames, not guessed hardware, and each frame
   * hands AdaptiveQuality two numbers (see core/AdaptiveQuality.js):
   *
   *  - `intervalMs`, the timestamp delta above. It is vsync-aligned, so a value
   *    well past one refresh is a frame the display missed, whatever the cause.
   *    The old loop timed itself with `performance.now()` deltas and judged their
   *    p95 against 16.667 ms, which an on-time 60 Hz frame measures at or above:
   *    every 60 Hz visitor ended at LOW @ 0.6 within about 9 s.
   *  - `workMs`, the CPU time of this callback: simulation, render submission.
   *
   * No samples while the menu is open (nothing worth measuring is rendering) or
   * while the context is lost (nothing renders at all), and a settle after the
   * menu closes, because the first frames back pay for pointer lock and focus.
   */
  let last = null;
  let menuWasOpen = false;
  function tick(timestamp) {
    const workStart = performance.now();
    const now = Number.isFinite(timestamp) ? timestamp : workStart;
    const intervalMs = last === null ? 1000 / 60 : now - last;
    last = now;
    app.loop.advance(intervalMs / 1000);
    const workMs = performance.now() - workStart;

    const menuOpen = app.pauseMenu.isOpen;
    if (menuWasOpen && !menuOpen) app.adaptiveQuality.suppress();
    menuWasOpen = menuOpen;

    if (!menuOpen && !app.engine.contextLost && app.adaptiveQuality.record({ intervalMs, workMs })) {
      const decision = app.adaptiveQuality.step();
      if (decision.changed) {
        // Tier first: on a demotion the scale returns to 1, and applying that
        // before the cheaper tier would size the canvas for one frame at the
        // dearer tier's cap at full resolution.
        if (decision.tier !== app.quality.tier) app.quality.setTier(decision.tier);
        app.engine.setResolutionScale(decision.scale);
      }
    }
  }

  // Frames that measure a transition rather than the steady state. A sector
  // crossing shows new rooms (uploads, maybe a first compile), and a resize or a
  // restored context reallocates every render target.
  app.museum.onSectorChange.on(() => app.adaptiveQuality.suppress(1000));
  app.engine.onResize.on(() => app.adaptiveQuality.suppress());
  app.engine.onContextRestored.on(() => app.adaptiveQuality.suppress(3000));

  /**
   * A tier change, AdaptiveQuality's or the menu's, compiles the new tier's
   * programs for every room at once, as the warm-up did for the boot tier (see
   * Engine.recompile). Without it the change voided the warm-up: the spot pool's
   * new size re-keyed every lit program, and the first visit to each room after
   * it compiled at the doorway. The frames that pay for the compile are kept out
   * of AdaptiveQuality twice: a settle from the change, and another once the
   * driver has finished, which on a slow one is long after the first ran out.
   *
   * Subscribed here, after boot, so it runs after the engine and the museum have
   * applied the tier: their listeners went on when they were built. Not while
   * the context is lost: there is nothing to compile into, and a restore
   * compiles on first use as it always has.
   */
  app.quality.onChange.on(() => {
    if (app.engine.contextLost) return;
    app.adaptiveQuality.suppress();
    app.engine.recompile({
      before: () => app.museum.showAllForPrewarm(),
      after: () => app.museum.restoreVisibility(),
    }).then(
      () => app.adaptiveQuality.suppress(),
      (error) => console.warn('Shader compile after a tier change failed; programs will compile on first use.', error),
    );
  });

  /**
   * Why the museum is not running right now: `'gate'` while the size or turn
   * notice is up, `'bfcache'` while the page sits in the back/forward cache. The
   * loop runs only when the set is empty, so the two can overlap in any order.
   * Every stop and start drops held keys and pending edges, so a key held as the
   * notice appeared does not walk the visitor off when it goes.
   *
   * Each start also asks AdaptiveQuality for a settle: the first frames after a
   * page comes back from the cache or out from behind the notice pay for whatever
   * the browser dropped meanwhile, and would read as missed frames. `suppress`
   * never shortens a settle already running, so the first start, inside the boot
   * warm-up, changes nothing.
   */
  const pauses = new Set();
  const start = () => {
    last = null;
    app.input.reset();
    app.adaptiveQuality.suppress();
    app.engine.renderer.setAnimationLoop(tick);
  };
  const pause = (why) => {
    if (pauses.has(why)) return;
    pauses.add(why);
    app.engine.renderer.setAnimationLoop(null);
    app.input.reset();
    // Silenced, its elements paused and its context suspended, by the same name: a
    // museum that is not running should not keep playing behind a notice or in a cache.
    app.audio.setSuppressed(why, true);
  };
  const resume = (why) => {
    if (!pauses.delete(why)) return;
    app.audio.setSuppressed(why, false);
    if (pauses.size === 0) start();
  };
  const syncGate = (reason) => (reason ? pause('gate') : resume('gate'));

  // The window can have become too small while the museum was building, when
  // nothing was listening for it, so the gate is checked once more before the
  // first frame.
  onGateChange = syncGate;
  if (gate()) pause('gate');
  else start();

  /**
   * Release the WebGL context and the Rapier world when the page goes away, and
   * only then.
   *
   * Browsers cap the number of live WebGL contexts (Chrome drops the oldest at
   * around sixteen), and a renderer that is never disposed keeps its context,
   * its render targets, and the physics world's wasm memory alive past
   * navigation. That leak is invisible in ordinary use — you only have one page —
   * but it surfaces immediately in an end-to-end suite, where a dozen sequential
   * page loads exhaust the pool and later boots fail to acquire a context at all.
   *
   * `pagehide` rather than `unload`, because `unload` prevents the page from
   * entering the back/forward cache and is deprecated in modern browsers.
   *
   * A `persisted` pagehide is the page going *into* that cache, not away for good.
   * Tearing down there (as this used to, unconditionally) meant Back restored a
   * page with no canvas and a stopped loop: a blank screen. So a cached
   * page only pauses, and `pageshow` with `persisted` resumes it.
   */
  let tornDown = false;
  window.addEventListener('pagehide', (e) => {
    if (e.persisted) {
      pause('bfcache');
      return;
    }
    if (tornDown) return;
    tornDown = true;
    onGateChange = null;
    unwatchGate();
    app.engine.renderer.setAnimationLoop(null);
    app.input.dispose();
    // Museum before engine: sectors dispose exhibit geometry, which has to happen
    // while the renderer and its context are still alive. Materials come from the
    // shared library, so the library disposes them once here rather than each sector
    // disposing the concrete every other sector is also using.
    app.museum.dispose();
    // After the museum, so the Music Box's voice has let go of the effects bus before
    // the bus closes the context under it.
    app.audio.dispose();
    app.contactShadow.dispose();
    app.materials.dispose();
    // The PMREMs, sky and fog (the scene environment owns all three).
    app.environment.dispose();
    app.engine.dispose();
    app.physics.dispose();
  });
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted || tornDown) return;
    // The window may have been resized while the page was cached. The gate is
    // re-read here rather than trusting a resize event to arrive in time.
    syncGate(gate());
    resume('bfcache');
  });

  window.__museum = {
    engine: app.engine, loop: app.loop, quality: app.quality, physics: app.physics,
    adaptiveQuality: app.adaptiveQuality, capabilities: app.capabilities, motion: app.motion,
    safety: app.safety, materials: app.materials, environment: app.environment,
    contactShadow: app.contactShadow, setQualityChoice: app.setQualityChoice,
    input: app.input, character: app.character, cameraRig: app.cameraRig,
    museum: app.museum, registry: app.registry, ledger: app.ledger,
    interaction: app.interaction, pauseMenu: app.pauseMenu, arrival: app.arrival, guide: app.guide, touch: app.touch,
    audio: app.audio, soundButton: app.soundButton,
    lifecycle: { get paused() { return [...pauses]; } },
    FOCUS,
  };
}
