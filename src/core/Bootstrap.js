import * as THREE from 'three';
import { Loop } from './Loop.js';
import { Engine } from './Engine.js';
import { Quality, pickTier, detectCapabilities, TIERS } from './Quality.js';
import { AdaptiveQuality } from './AdaptiveQuality.js';
import { safeLocalStorage } from './Storage.js';
import {
  readQualityChoice, writeQualityChoice, pinnedTierFor, applyQualityChoice,
} from './DisplaySettings.js';
import { MotionPreference, detectReducedMotion } from './Motion.js';
import { Safety, MUSEUM_BOUNDS, SPAWN } from './Safety.js';
import { Physics } from './Physics.js';
import { Assets } from './Assets.js';
import { Input, FOCUS } from './Input.js';
import { Interaction } from './Interaction.js';
import { Character } from '../character/Character.js';
import { CameraRig } from '../character/CameraRig.js';
import { MaterialLibrary } from '../world/build/Materials.js';
import { loadSurfaceSets, surfaceFileCount } from '../world/build/SurfaceSets.js';
import { RoomBuilder } from '../world/build/RoomBuilder.js';
import { ModelLibrary } from '../world/build/ModelLibrary.js';
import { SceneEnvironment, prepareStudio } from '../world/build/Environment.js';
import { ENVIRONMENT, VISITOR, PROPS } from './assetManifest.js';
import { assetUrl } from './assetUrl.js';
import { ContactShadow } from '../world/build/ContactShadow.js';
import { FOOTPRINTS } from '../world/build/Dressing.js';
import { Museum } from '../world/Museum.js';
import { ExhibitRegistry } from '../exhibits/ExhibitRegistry.js';
import { VisitLedger } from '../story/VisitLedger.js';
import { FONT } from '../ui3d/DiegeticText.js';
import { PauseMenu } from '../ui/PauseMenu.js';
import { SoundButton } from '../ui/SoundButton.js';
import { AudioSettings } from '../audio/AudioSettings.js';
import { AudioBus } from '../audio/AudioBus.js';

/** The furniture the rooms are dressed with that arrives as a model. */
const BOOT_PROPS = Object.keys(FOOTPRINTS).filter((kind) => kind in PROPS);

/**
 * Files fetched during boot: the two fonts, every file of the surface texture
 * sets, the studio HDRI, the character model and the furniture.
 *
 * The asset stage divides by at least this many, because `Assets` only learns of
 * a load when it starts: whichever finished first would otherwise show a full bar.
 */
export const BOOT_ASSET_COUNT = 2 + surfaceFileCount() + 1 + 1 + BOOT_PROPS.length;

/**
 * Pure wiring: constructs every subsystem the museum needs, in the order
 * that has always mattered (quality probe before the renderer, physics
 * before the character, wings before nothing here — wing construction is
 * `WingLoader.js`'s job, driven by `ctx`/`museum`/`registry` handed back
 * from this function), and returns them as one bag for `main.js` and
 * `Simulation.js` to draw from. No behaviour lives here beyond construction
 * order and the one-time hookups (exclude collider, click-to-lock) that
 * have to happen exactly once at boot.
 *
 * `loader` is created by `main.js`, before anything here can throw, so a failed
 * boot always has a card to show; this function only reports progress to it.
 */
export async function bootstrap({ container, loader = null }) {
  const probe = new THREE.WebGLRenderer();
  const capabilities = detectCapabilities(probe);
  const tier = pickTier(capabilities);
  // dispose() frees three's resources but not the context; without the second
  // call every boot held two live contexts until GC (see Engine.dispose).
  probe.dispose();
  probe.forceContextLoss();

  // Read at boot, and kept in sync: a visitor who turns the OS setting on mid-visit
  // gets it applied without reloading.
  const motion = new MotionPreference({ reduced: detectReducedMotion(window) });
  try {
    window.matchMedia('(prefers-reduced-motion: reduce)')
      .addEventListener('change', (e) => motion.setSystem(e.matches));
  } catch { /* older browsers: the boot-time value stands */ }

  // A tier the visitor chose in the pause menu on an earlier visit. It starts
  // the museum at that tier, so the renderer is never built at one tier and
  // switched a frame later, and it pins the controller below.
  const storage = safeLocalStorage();
  const storedTier = pinnedTierFor(readQualityChoice(storage));

  const quality = new Quality(storedTier ?? tier);
  const engine = new Engine({ container, quality });
  loader?.stage('engine', 1);

  /**
   * Runtime quality control, seeded from the detected tier.
   *
   * The ceiling is HIGH on desktop and LOW on mobile. `pickTier` never returns
   * HIGH on its own any more — nothing a browser reports predicts fill rate — so
   * this is what actually reaches it, from measured frame time. Mobile is held at
   * LOW regardless of how fast it measures, because a phone that renders a fast
   * window is a phone that has not thermally throttled yet.
   */
  const adaptiveQuality = new AdaptiveQuality({
    tier,
    ceiling: capabilities.isMobile ? TIERS.LOW : TIERS.HIGH,
  });
  if (storedTier) adaptiveQuality.pin(storedTier);

  /**
   * The pause menu's Display row: 'auto' | 'low' | 'medium' | 'high'.
   *
   * A tier pins the controller, so its next decision cannot overwrite the
   * choice the way it used to about a second later; 'auto' hands it back. The
   * choice is stored either way, so Auto also clears a pin from an earlier
   * visit. See core/DisplaySettings.js.
   */
  const setQualityChoice = (choice) => {
    if (!applyQualityChoice(choice, { adaptiveQuality, quality, engine })) return false;
    writeQualityChoice(storage, choice);
    return true;
  };

  const loop = new Loop({ hz: 60 });
  const safety = new Safety({ bounds: MUSEUM_BOUNDS, spawn: SPAWN });

  const assets = new Assets();
  assets.onProgress.on(({ loaded, total }) => {
    loader?.stage('assets', loaded / Math.max(total, BOOT_ASSET_COUNT));
  });

  // Fail loudly at boot if a font is missing, rather than rendering blank labels.
  // The surface textures load alongside, behind the loader, so no wall or floor
  // pops from flat to textured after the museum opens; a set that fails is
  // flat instead (SurfaceSets.js), never a boot error.
  // The studio HDRI likewise: without it the environment falls back to the
  // procedural studio it always had.
  //
  // Everything the boot will need is asked for here at once, the physics engine and the
  // models included. Each used to start when the last had finished, so a slow connection
  // paid for the queue as well as the bytes.
  const models = new ModelLibrary(assets);
  const [physics, textures, hdr] = await Promise.all([
    Physics.create().then((created) => { loader?.stage('physics', 1); return created; }),
    loadSurfaceSets(assets),
    assets.loadHDR(assetUrl(ENVIRONMENT.studio)).catch((error) => {
      console.warn('[environment] studio HDRI did not load; using the procedural studio', error);
      return null;
    }),
    assets.loadFont(FONT.sans),
    assets.loadFont(FONT.mono),
    // Only a head start: whoever uses the model loads it again from the cache, or
    // retries it and reports the failure there.
    assets.loadGLTF(assetUrl(VISITOR.path)).catch(() => {}),
    ...BOOT_PROPS.map((name) => models.load(name).catch(() => {})),
  ]);

  /**
   * A floor under the whole building, far below it.
   *
   * Defence in depth, and deliberately physical rather than conditional: the
   * out-of-bounds recovery below should catch every fall long before anything
   * reaches this, but if that logic is ever wrong, a visitor lands on concrete
   * instead of falling forever. It sits well under `MUSEUM_BOUNDS.min.y`, so
   * recovery always fires first and this is never somewhere a visitor stands.
   */
  physics.addStaticCuboid({
    size: { x: 220, y: 2, z: 90 },
    position: { x: 58, y: -14, z: -8 },
  });

  const materials = new MaterialLibrary(quality, { textures });
  // Soft ambient and studio reflections from the HDRI, the sky and the fog, all
  // built here once (never per frame) from files already loaded. Right after
  // the library, so every reflective material is given the studio map, including
  // the ones the character and the wings create later. The PMREMs live only on the
  // GPU, so a restored context rebuilds them. See world/build/Environment.js.
  const studio = hdr ? prepareStudio(hdr) : null;
  hdr?.dispose();
  const environment = new SceneEnvironment({
    renderer: engine.renderer, scene: engine.scene, materials, studio,
  });
  engine.onContextRestored.on(() => environment.rebuild());
  const rooms = new RoomBuilder({ materials, physics });
  // The camera's heading leads the sun's shadow frustum (see LightRig.follow).
  const museum = new Museum({ scene: engine.scene, quality, camera: engine.camera });
  const registry = new ExhibitRegistry();
  const ledger = new VisitLedger({});

  /**
   * `instruments` is the one capability an exhibit needs that is not about
   * building geometry: the Engine Telemetry panel measures the renderer and the
   * museum it is standing in, and the loop's display frames. It reads
   * `loop.frame` and `loop.frameMsAt(n)` (the raw, unclamped delta of each of
   * the last 16 frames), so its FRAME row is the browser's frame time rather
   * than the fixed step's; without `loop` here that row reads 'not reported'.
   *
   * Deliberately a narrow named object rather than putting `engine` into `ctx`.
   * Every wing builder receives `ctx`, and handing all of them the renderer would
   * quietly invite an exhibit to reach for it — the discipline that exhibits talk
   * to materials, physics and assets is worth more than the two lines saved.
   */
  const ctx = {
    assets, materials, models, physics, quality, rooms,
    motion,
    instruments: { renderer: engine.renderer, museum, adaptiveQuality, safety, loop },
  };

  // SPAWN, which is also Safety's fallback, so the place a visitor arrives and
  // the place they are returned to with nothing recorded cannot drift apart. It
  // stands the capsule on the atrium floor (y 0.79, BODY.standOffset) rather
  // than dropping it 0.61 m from y 1.4 on the first frame.
  //
  // z: 3.0 clears the south wall by a healthy margin at CAMERA.defaultDistance
  // (5.4 m): the camera's 0.2 m sphere reaches the wall's inner face (8.825)
  // only for a body south of z 8.625 - 5.4 cos(0.22) = 3.36 (measured in the
  // running app: the arm is wall-limited from z 3.4, free at 3.3), so 3.0
  // opens on the full, unoccluded shot rather than an occlusion-pulled one.
  const character = await Character.create({
    physics, assets, scene: engine.scene, materials, position: { ...SPAWN },
  });

  // The soft dark blob under the character, on every tier: on LOW the only cue
  // that joins the feet to the floor, on MEDIUM/HIGH the contact term under the
  // sun's shadow. The character places it once per rendered frame
  // (Character.render) and hides it with the body. See
  // world/build/ContactShadow.js.
  const contactShadow = new ContactShadow({ quality });
  engine.scene.add(contactShadow.object3D);
  character.setContactShadow(contactShadow);

  const input = new Input({ target: engine.renderer.domElement });
  const cameraRig = new CameraRig({ camera: engine.camera, physics, motion });
  // Excludes the character's own capsule from the camera's sphere casts, so the
  // spring arm does not treat the visitor's body as a wall to pull in behind.
  cameraRig.setExcludeCollider(character.capsule.collider);
  const interaction = new Interaction({
    input, cameraRig, character, ledger, registry,
  });

  /**
   * Sound. Built here, after `input` (its M key) and the museum (its active sector),
   * and before the wings, which main.js loads next: exhibits find the bus on
   * `ctx.audio` when they build. Nothing audible exists yet. The bus makes its
   * context in the visitor's first trusted gesture, so `ctx.audio.context` is null
   * until then and every consumer reads it live. The settings share the one
   * guarded `storage` handle the display choice uses.
   */
  const audioSettings = new AudioSettings({ storage });
  const audio = new AudioBus({ input, museum, settings: audioSettings });
  ctx.audio = audio.port;

  const pauseMenu = new PauseMenu({
    container,
    input,
    quality,
    ledger,
    motion,
    audio,
    onRecover: () => character.teleport(safety.recoveryPoint()),
    adaptiveQuality,
    onQualityChoice: setQualityChoice,
  });
  const soundButton = new SoundButton({ container, audio });

  engine.renderer.domElement.addEventListener('click', () => {
    if (input.focus === FOCUS.WORLD) input.requestPointerLock();
  });

  return {
    loader, quality, engine, loop, physics, assets, materials, models, rooms, museum,
    registry, ledger, ctx, character, input, cameraRig, interaction, pauseMenu,
    adaptiveQuality, capabilities, motion, environment, safety, contactShadow,
    setQualityChoice, audio, audioSettings, soundButton,
  };
}
