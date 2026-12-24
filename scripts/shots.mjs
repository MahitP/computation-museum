#!/usr/bin/env node
/**
 * shots.mjs: render named or ad-hoc viewpoints of the running museum to PNG.
 *
 * The visual overhaul is judged by looking at it, and the end-to-end suite's
 * browser renders in software at two or three frames a second with none of the
 * GPU's filtering. This drives the same Chromium with the Mac's GPU (ANGLE on
 * Metal, in the new headless mode), pins the quality tier, poses the camera,
 * lets text and lights settle, and saves one 1440x900 PNG per view.
 *
 * ## Usage
 *
 *   node scripts/shots.mjs --port 5611                 # every view in shots.views.json
 *   node scripts/shots.mjs --port 5611 --only atrium-entry,dock-hello-world
 *   node scripts/shots.mjs --port 5611 --view "desk,2,3,0.4,0.2,5"
 *   node scripts/shots.mjs --port 5611 --view "deck,88,-16,1.57,0.2,5,3"
 *   node scripts/shots.mjs --port 5611 --dock maze-explorer
 *   node scripts/shots.mjs --port 5611 --free "beam,0,7,8,0,1,-9"
 *   node scripts/shots.mjs --url http://localhost:5611/ --out /some/dir --tier medium
 *
 * `--view`, `--dock` and `--free` may each be given several times. When any of
 * them is given, the views file is used only for the names in `--only`.
 *
 * | Flag | Meaning |
 * |---|---|
 * | `--port N` | Dev server port, 5600 to 5699 (default 5611). A server already answering there is reused and left running; otherwise vite is started for this worktree and stopped at the end. |
 * | `--url U` | Use this page instead (a server you started, a preview build). Nothing is started or stopped. |
 * | `--only a,b` | Only these names from the views file. |
 * | `--view "name,x,z,yaw,pitch,dist[,floor]"` | An orbit view: the visitor stands at (x, z) on the floor at height `floor` (default 0; the mezzanine deck is 3), the camera orbits at `yaw`, `pitch` (radians) and `dist` metres. Yaw 0 looks toward -z, and the camera sits at +z of the visitor. |
 * | `--dock id` | Engage the exhibit `id` and shoot from its dock camera. Saved as `dock-<id>.png`. |
 * | `--free "name,px,py,pz,lx,ly,lz[,fov]"` | A free camera at p looking at l, with the visitor hidden. For beauty shots. |
 * | `--out DIR` | Where the PNGs go (default: `museum/shots/` in the system temp folder; never the repo). |
 * | `--tier T` | `high` (default), `medium`, `low` or `auto`. |
 * | `--views FILE` | A different views file (default `scripts/shots.views.json`). |
 * | `--steps N` | Fixed steps to settle before each shot (default 60). |
 * | `--list` | Print the view names and the exhibit ids, then exit. |
 *
 * ## The views file
 *
 * `scripts/shots.views.json` is an array. Each entry is one of:
 *
 *   { "name": "...", "x": 0, "z": 5, "floor": 0, "yaw": 0, "pitch": 0.2, "dist": 6 }
 *   { "name": "...", "dock": "<exhibit-id>" }
 *   { "name": "...", "free": { "pos": [x, y, z], "look": [x, y, z], "fov": 58,
 *                              "stand": [x, z, floor] } }
 *
 * Orbit views use the real camera rig, so walls pull the camera in exactly as
 * they do for a visitor; `face` (radians) turns the visitor, otherwise it faces
 * away from the camera. Free views bypass the rig: the visitor is hidden and
 * stood at `stand` (default: under the camera, on the ground floor) so the
 * rooms around the camera are the active ones. The rig would overwrite the
 * camera on the next fixed step, so a free view is rendered once, directly,
 * after the settle.
 *
 * ## What it does to the page
 *
 * Waits for `window.__museum` and the first frames, pins the tier with
 * `__museum.setQualityChoice`, waits for the tier's shader compile, then stops
 * the animation loop and drives `loop.advance(1 / 60)` itself, yielding to the
 * page between steps so troika's typesetting workers can deliver. The DOM
 * sound button is hidden. Each run uses a fresh browser profile, so the pinned
 * tier is not remembered by anything.
 *
 * The WebGL renderer string is printed. If it names SwiftShader the GPU was
 * not available and the shots are software-rendered: still correct, but slow
 * and without anisotropic filtering, and the script says so.
 */

import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Screenshots are working files, so the default output is outside the repository. */
const SCRATCH = process.env.SHOTS_SCRATCH || join(tmpdir(), 'museum');

const VIEWPORT = { width: 1440, height: 900 };

// The new headless mode (`channel: 'chromium'`) is the full browser without a
// window, and it keeps the GPU process; the old headless shell is the one that
// falls back to SwiftShader. The flags ask for ANGLE's Metal backend and stop
// the blocklist from vetoing it under automation.
const GPU_ARGS = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'];

function parseArgs(argv) {
  const out = {
    port: 5611, url: null, only: null, out: join(SCRATCH, 'shots'), tier: 'high',
    views: join(ROOT, 'scripts', 'shots.views.json'), steps: 60, list: false,
    adhoc: [],
  };
  const num = (s, what) => {
    const n = Number(s);
    if (!Number.isFinite(n)) throw new Error(`${what}: "${s}" is not a number`);
    return n;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = () => {
      i += 1;
      if (i >= argv.length) throw new Error(`${flag} needs a value`);
      return argv[i];
    };
    switch (flag) {
      case '--port': out.port = num(value(), '--port'); break;
      case '--url': out.url = value(); break;
      case '--only': out.only = value().split(',').map((s) => s.trim()).filter(Boolean); break;
      case '--out': out.out = resolve(value()); break;
      case '--tier': out.tier = value(); break;
      case '--views': out.views = resolve(value()); break;
      case '--steps': out.steps = num(value(), '--steps'); break;
      case '--list': out.list = true; break;
      case '--view': {
        const [name, ...rest] = value().split(',').map((s) => s.trim());
        if (rest.length < 5) throw new Error('--view wants "name,x,z,yaw,pitch,dist[,floor]"');
        const [x, z, yaw, pitch, dist, floor = 0] = rest.map((s) => num(s, '--view'));
        out.adhoc.push({ name, x, z, yaw, pitch, dist, floor });
        break;
      }
      case '--dock': {
        const id = value();
        out.adhoc.push({ name: `dock-${id}`, dock: id });
        break;
      }
      case '--free': {
        const [name, ...rest] = value().split(',').map((s) => s.trim());
        if (rest.length < 6) throw new Error('--free wants "name,px,py,pz,lx,ly,lz[,fov]"');
        const n = rest.map((s) => num(s, '--free'));
        const free = { pos: n.slice(0, 3), look: n.slice(3, 6) };
        if (n.length > 6) free.fov = n[6];
        out.adhoc.push({ name, free });
        break;
      }
      case '--help': case '-h':
        out.help = true; break;
      default:
        throw new Error(`Unknown argument ${flag}. See the header of scripts/shots.mjs.`);
    }
  }
  if (!['high', 'medium', 'low', 'auto'].includes(out.tier)) {
    throw new Error(`--tier ${out.tier}: expected high, medium, low or auto`);
  }
  if (!out.url && !(out.port >= 5600 && out.port <= 5699)) {
    throw new Error(`--port ${out.port}: the overhaul's dev servers live on 5600 to 5699`);
  }
  return out;
}

async function answers(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Starts vite for this worktree unless something already answers on the port. */
async function ensureServer(port) {
  const url = `http://localhost:${port}/`;
  if (await answers(url)) return { url, stop: async () => {} };

  const vite = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(process.execPath, [vite, '--port', String(port), '--strictPort'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  let exited = false;
  child.on('exit', () => { exited = true; });

  const deadline = Date.now() + 30_000;
  while (!(await answers(url))) {
    if (exited) throw new Error(`vite exited before serving on ${port}:\n${log}`);
    if (Date.now() > deadline) {
      child.kill();
      throw new Error(`vite did not answer on ${port} within 30 s:\n${log}`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  const stop = () => new Promise((done) => {
    if (exited) { done(); return; }
    child.once('exit', () => done());
    child.kill();
  });
  return { url, stop };
}

async function loadViews(file) {
  const views = JSON.parse(await readFile(file, 'utf8'));
  if (!Array.isArray(views)) throw new Error(`${file}: expected an array of views`);
  return views;
}

// ---------------------------------------------------------------------------
// In-page helpers. Each runs inside the museum's page through page.evaluate, so
// they can use nothing from this file's scope.
// ---------------------------------------------------------------------------

/** Advance `n` fixed steps, yielding between them so worker messages land. */
const pageSettle = async (n) => {
  const m = window.__museum;
  for (let i = 0; i < n; i += 1) {
    m.loop.advance(1 / 60);
    // A macrotask, not a microtask: troika's typesetting results arrive as
    // worker messages, which a synchronous run of steps would never see.
    await new Promise((r) => setTimeout(r, 0));
  }
};

const pagePose = async ({ view, steps }) => {
  const m = window.__museum;
  const settle = async (n) => {
    for (let i = 0; i < n; i += 1) {
      m.loop.advance(1 / 60);
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  const key = (type, code, k) => document.dispatchEvent(
    new KeyboardEvent(type, { code, key: k, bubbles: true }),
  );
  const drawOnce = () => {
    m.museum.updatePortalVisibility(m.engine.camera);
    m.engine.render();
  };

  // Whatever the last view left behind: a dock, a hidden visitor, a custom fov.
  if (m.interaction.state !== 'free') {
    key('keydown', 'Escape', 'Escape');
    key('keyup', 'Escape', 'Escape');
    for (let i = 0; i < 240 && m.interaction.state !== 'free'; i += 1) m.loop.advance(1 / 60);
  }
  m.character.setHidden('shots', false);
  if (m.engine.camera.fov !== window.__shotsFov) {
    m.engine.camera.fov = window.__shotsFov;
    m.engine.camera.updateProjectionMatrix();
  }

  if (view.dock) {
    const exhibit = m.registry.all.find((e) => e.id === view.dock);
    if (!exhibit) {
      return { error: `no exhibit "${view.dock}"; ids: ${m.registry.all.map((e) => e.id).join(', ')}` };
    }
    m.character.placeOnFloor(exhibit.operatePosition);
    m.cameraRig.snap();
    await settle(40);
    key('keydown', 'KeyE', 'e');
    key('keyup', 'KeyE', 'e');
    for (let i = 0; i < 150 && m.interaction.state !== 'docked'; i += 1) m.loop.advance(1 / 60);
    if (m.interaction.state !== 'docked') {
      return { error: `"${view.dock}" did not dock (state ${m.interaction.state}, candidate ${m.interaction.candidate?.id ?? 'none'})` };
    }
    await settle(steps);
    return { sector: m.museum.activeSectorId };
  }

  if (view.free) {
    const { pos, look, fov, stand } = view.free;
    const [sx, sz, sy = 0] = stand ?? [pos[0], pos[2], 0];
    m.character.placeOnFloor({ x: sx, y: sy, z: sz });
    m.character.setHidden('shots', true);
    m.cameraRig.snap();
    await settle(steps);
    const camera = m.engine.camera;
    if (Number.isFinite(fov)) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    camera.position.set(pos[0], pos[1], pos[2]);
    camera.lookAt(look[0], look[1], look[2]);
    camera.updateMatrixWorld(true);
    // Not through loop.advance: a fixed step hands the camera back to the rig.
    drawOnce();
    return { sector: m.museum.activeSectorId };
  }

  const { x, z, floor = 0, yaw = 0, pitch = 0.22, dist = 5 } = view;
  // Facing away from the camera unless told otherwise, as after walking there.
  m.character.placeOnFloor({ x, y: floor, z }, Number.isFinite(view.face) ? view.face : yaw);
  m.cameraRig.yaw = yaw;
  m.cameraRig.pitch = pitch;
  m.cameraRig.distance = dist;
  m.cameraRig.snap();
  await settle(steps);
  return { sector: m.museum.activeSectorId };
};

// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    const src = await readFile(fileURLToPath(import.meta.url), 'utf8');
    console.log(src.slice(src.indexOf('/**'), src.indexOf('*/') + 2));
    return;
  }

  const fileViews = await loadViews(args.views);
  let views;
  if (args.adhoc.length) {
    const named = args.only ? fileViews.filter((v) => args.only.includes(v.name)) : [];
    views = [...named, ...args.adhoc];
  } else {
    views = args.only ? fileViews.filter((v) => args.only.includes(v.name)) : fileViews;
  }
  if (args.only) {
    const missing = args.only.filter((n) => !fileViews.some((v) => v.name === n));
    if (missing.length) throw new Error(`--only: no view named ${missing.join(', ')} in ${args.views}`);
  }

  const server = args.url ? { url: args.url, stop: async () => {} } : await ensureServer(args.port);
  let browser;
  let failed = 0;
  try {
    // Playwright's own Chromium first, then an installed Chrome (both keep the
    // GPU in the new headless mode), then the headless shell.
    for (const channel of ['chromium', 'chrome', undefined]) {
      try {
        browser = await chromium.launch({ channel, headless: true, args: GPU_ARGS });
        break;
      } catch (error) {
        if (!channel) throw error;
        console.warn(`${channel} unavailable: ${String(error.message).split('\n')[0]}`);
      }
    }
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (msg) => { if (msg.type() === 'error') pageErrors.push(msg.text()); });

    await page.goto(new URL('museum.html', server.url).href, { waitUntil: 'load' });
    await page.waitForFunction(
      () => window.__museum?.character !== undefined && window.__museum.loop.frame > 3,
      null, { timeout: 120_000 },
    );

    const renderer = await page.evaluate(() => {
      const gl = window.__museum.engine.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    });
    const software = /swiftshader|llvmpipe|software/i.test(renderer);
    console.log(`WebGL renderer: ${renderer}`);
    if (software) console.warn('No GPU: these shots are software-rendered (slow, no anisotropic filtering).');

    if (args.list) {
      const ids = await page.evaluate(() => window.__museum.registry.all.map((e) => e.id));
      console.log(`Views (${fileViews.length}): ${fileViews.map((v) => v.name).join(', ')}`);
      console.log(`Exhibits (${ids.length}): ${ids.join(', ')}`);
      return;
    }

    // Pin the tier while the page's own loop is still running: the change
    // compiles every room's programs for the new tier over the next frames
    // (main.js, quality.onChange), and those frames need the animation loop.
    await page.evaluate((tier) => window.__museum.setQualityChoice(tier), args.tier);
    await page.waitForTimeout(software ? 6000 : 1500);
    await page.evaluate(() => {
      const m = window.__museum;
      // From here the script is the only thing advancing time.
      m.engine.renderer.setAnimationLoop(null);
      window.__shotsFov = m.engine.camera.fov;
      const style = document.createElement('style');
      // The sound button, its live region and the loader's last fade: DOM over
      // the canvas has no place in a picture of the scene.
      style.textContent = '#sound-toggle, #sound-status, #loader { display: none !important; }';
      document.head.appendChild(style);
    });
    await page.evaluate(pageSettle, 10);
    const tier = await page.evaluate(() => window.__museum.quality.tier);
    console.log(`Quality tier: ${typeof tier === 'string' ? tier : JSON.stringify(tier)}`);

    await mkdir(args.out, { recursive: true });
    for (const view of views) {
      if (!view.name || /[\\/]/.test(view.name)) throw new Error(`Bad view name: ${JSON.stringify(view)}`);
      const started = Date.now();
      const result = await page.evaluate(pagePose, { view, steps: args.steps });
      if (result?.error) {
        failed += 1;
        console.error(`  FAILED ${view.name}: ${result.error}`);
        continue;
      }
      const file = isAbsolute(args.out) ? join(args.out, `${view.name}.png`) : resolve(args.out, `${view.name}.png`);
      await page.screenshot({ path: file, type: 'png' });
      console.log(`  ${view.name}.png  (sector ${result.sector}, ${Date.now() - started} ms)`);
    }
    console.log(`${views.length - failed} of ${views.length} shots in ${args.out}`);
    if (pageErrors.length) {
      console.warn(`Page errors (${pageErrors.length}):`);
      for (const e of pageErrors.slice(0, 10)) console.warn(`  ${e}`);
    }
  } finally {
    await browser?.close();
    await server.stop();
  }
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
