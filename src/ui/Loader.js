/**
 * The loader's colours: the front page's, so arriving from it changes nothing.
 *
 * `amber` is PALETTE.amber, written out rather than imported: Materials.js imports
 * three.js, and this module is loaded before the size gate, where a phone that is
 * about to be turned away should not download a renderer. LoaderBoot.test.js checks
 * that it still matches the palette, and that `text` reads on it.
 */
export const LOADER_COLORS = Object.freeze({
  amber: '#FFA51F',
  text: '#24272b',
  button: '#ffffff',
});

/**
 * Boot stages in the order they run, with each one's share of the bar.
 *
 * The old bar counted fetched assets and nothing else: two fonts and the robot
 * model. The fonts start first, so it read 50% and then 100% before the model had
 * even arrived, and then sat at 100% through model fitting and the construction of
 * all ten wings, which is most of a cold boot. These weights give each stage a
 * share of the bar instead, sized by how much work it does rather than measured
 * per machine:
 *
 * - `engine`: the capability probe and the renderer.
 * - `physics`: the environment map, then Rapier's wasm initialisation and world.
 * - `assets`: two fonts and the character model, the only network fetches.
 * - `wings`: the ten wings, one tick each from WingLoader. Hundreds of text meshes
 *   and every exhibit's geometry, so the largest share.
 * - `warmup`: compiling shaders before the first frame, so they do not stall it.
 *
 * Frozen all the way down so a stage cannot be reweighted by accident at runtime.
 */
export const LOAD_STAGES = Object.freeze([
  Object.freeze(['engine', 0.05]),
  Object.freeze(['physics', 0.10]),
  Object.freeze(['assets', 0.30]),
  Object.freeze(['wings', 0.45]),
  Object.freeze(['warmup', 0.10]),
]);

/**
 * Overall progress, 0..1, when `stage` is a fraction `f` of the way through.
 *
 * Every earlier stage counts as complete. `f` is clamped to [0, 1], and anything
 * that is not a finite number counts as 0, so a bad tick can never report more
 * than its own stage's share. (Keeping the bar from moving backwards is
 * `Loader#stage`'s job.) The result is clamped to 1 as well: these weights
 * happen to sum to exactly 1.0 in floating point, and a reweighting whose sum
 * lands a hair over should still report 1, not 1.0000000000000002.
 *
 * @returns {number | null} null for a stage that does not exist
 */
export function stageProgress(stage, f) {
  let before = 0;
  for (const [name, weight] of LOAD_STAGES) {
    if (name === stage) {
      const done = Number.isFinite(f) ? Math.min(1, Math.max(0, f)) : 0;
      return Math.min(1, before + weight * done);
    }
    before += weight;
  }
  return null;
}

/** Why boot failed, as far as the visitor needs to know. */
export const BOOT_ERROR_KINDS = Object.freeze(['webgl', 'asset', 'unknown']);

/** A boot failure whose cause is already known, so it need not be guessed from the message. */
export class BootError extends Error {
  constructor(kind, message, options) {
    super(message, options);
    this.name = 'BootError';
    this.kind = kind;
  }
}

/**
 * Messages from the places a boot fetch can fail, in every engine we target:
 * `Assets.loadFont` ("... returned 404"), three's FileLoader for the model
 * ("... responded with 404: Not Found"), fetch's own network failures (Chrome
 * "Failed to fetch", Firefox "NetworkError when attempting to fetch resource",
 * Safari "Load failed"), and a lazily loaded code chunk that did not arrive
 * (Chrome and Firefox name the "dynamically imported module", Safari says
 * "Importing a module script failed").
 */
const ASSET_FAILURE = /returned \d{3}|responded with \d{3}|Failed to fetch|NetworkError|Load failed|dynamically imported module|Importing a module script failed/i;

/**
 * Sort a boot failure into one of `BOOT_ERROR_KINDS`, so the error card can say
 * something a visitor can act on. A `BootError` already knows its kind; anything
 * else is read from its message. WebGL is tested before assets: three's renderer
 * fails with "Error creating WebGL context." when hardware acceleration is off,
 * and that has nothing to do with the network.
 */
export function classifyBootError(err) {
  if (BOOT_ERROR_KINDS.includes(err?.kind)) return err.kind;
  const text = String(err?.message ?? err ?? '');
  if (/WebGL/i.test(text)) return 'webgl';
  if (ASSET_FAILURE.test(text)) return 'asset';
  return 'unknown';
}

/** What the error card says for each kind of failure. */
export const BOOT_ERROR_MESSAGES = Object.freeze({
  webgl: "This browser can't start WebGL 2, which the museum's renderer needs. "
    + 'A current Chrome, Edge, Firefox or Safari with hardware acceleration on will run it.',
  asset: "A file the museum needs didn't arrive. Check your connection, then reload.",
  unknown: 'Something went wrong while the museum was opening. Reloading usually fixes it.',
});

/** The error's own text is shown small under the message, and never more than this. */
export const BOOT_ERROR_DETAIL_MAX = 200;

/** The error's message, cut to `BOOT_ERROR_DETAIL_MAX` characters with an ellipsis. */
export function bootErrorDetail(err) {
  const text = String(err?.message ?? err ?? '').trim();
  if (text.length <= BOOT_ERROR_DETAIL_MAX) return text;
  return `${text.slice(0, BOOT_ERROR_DETAIL_MAX - 1)}…`;
}

/**
 * Whether this browser can create a WebGL 2 context, which three.js r185 requires.
 *
 * Checked before anything heavy is downloaded or built, so a visitor with
 * hardware acceleration off gets a sentence that names the problem rather than a
 * stack trace in a console they will never open. The test context is released at
 * once with WEBGL_lose_context: browsers cap the number of live contexts, and the
 * real renderer is about to ask for one.
 */
export function hasWebGL2(doc = globalThis.document) {
  try {
    const gl = doc.createElement('canvas').getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

const GITHUB_URL = 'https://github.com/MahitP';

/**
 * Boot progress, and the card that replaces it when boot fails.
 *
 * One of the museum's few pieces of DOM, alongside the pause menu and the size
 * notice in museum.html; everything else is geometry. `main.js` creates it before
 * anything can fail, so the catch around boot always has somewhere to say so.
 */
export class Loader {
  constructor(container, { doc = globalThis.document, reload = () => globalThis.location?.reload() } = {}) {
    this.container = container;
    this.doc = doc;
    this._reload = reload;
    this._max = 0;
    this._removeTimer = null;
    this.failed = false;

    this.el = doc.createElement('div');
    this.el.id = 'loader';
    // The bar is the building: the finished picture, uncovered from west to east over a
    // faint one, in the order the rooms are built. It is framed exactly as the arrival's
    // first frame is (see world/cutaway.js), so the loader fades onto the same view.
    this.el.innerHTML = `
      <div class="loader-track" role="progressbar" aria-label="Opening the museum"
           aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
        <img src="./site/building-small.webp" alt="" />
        <div class="loader-bar"><img src="./site/building-small.webp" alt="" /></div>
      </div>
      <div class="loader-title">The<br />Computation<br />Museum</div>
      <div class="loader-inner">
        <div class="loader-pct" aria-hidden="true">0%</div>
        <div>Opening the museum</div>
      </div>`;

    const C = LOADER_COLORS;
    const style = doc.createElement('style');
    style.textContent = `
      #loader { position: fixed; inset: 0; background: ${C.amber}; color: ${C.text}; z-index: 10;
        overflow: hidden; font: 400 1.1rem/1.5 'Inter', system-ui, sans-serif; transition: opacity .7s ease; }
      #loader.hidden { opacity: 0; pointer-events: none; }
      .loader-track { position: absolute; top: 0; left: 50%; height: 100%; aspect-ratio: 16 / 9; transform: translateX(-50%); }
      .loader-track img { position: absolute; top: 0; left: 0; height: 100%; aspect-ratio: 16 / 9; display: block; }
      .loader-track > img { opacity: .22; }
      .loader-bar { position: absolute; top: 0; left: 0; height: 100%; width: 0%; overflow: hidden; transition: width .3s ease; }
      .loader-title { position: absolute; left: max(4.2vw, 1rem + env(safe-area-inset-left)); top: 3.4rem; font-size: clamp(2.2rem, min(6.4vw, 14vh), 7.5rem);
        line-height: .92; letter-spacing: -.055em; }
      .loader-inner { position: absolute; right: max(4.5vw, 1rem + env(safe-area-inset-right)); bottom: clamp(1.5rem, 4vw, 3.5rem); text-align: right; }
      .loader-pct { font-size: clamp(2.6rem, 6vw, 6rem); line-height: 1; letter-spacing: -.05em; }
      .loader-fail { position: absolute; left: max(4.5vw, 1rem + env(safe-area-inset-left)); right: max(4.5vw, 1rem + env(safe-area-inset-right)); bottom: clamp(1.5rem, 6vw, 5rem); }
      .loader-fail h1 { font-size: clamp(2.6rem, 8vw, 8rem); font-weight: 400; line-height: .95; letter-spacing: -.05em;
        margin: 0 0 2rem; max-width: 9em; }
      .loader-fail p { margin: 0 0 1rem; max-width: 38em; }
      .loader-detail { font: 14px/1.5 'JetBrains Mono', ui-monospace, monospace; overflow-wrap: anywhere; }
      .loader-reload { margin: .6rem 0 1.4rem; padding: .72em 1.15em; font: inherit; line-height: 1.2; cursor: pointer;
        color: ${C.button}; background: ${C.text}; border: 0; }
      .loader-reload:focus-visible { outline: 3px solid ${C.text}; outline-offset: 3px; }
      .loader-links a { color: inherit; }`;

    doc.head.appendChild(style);
    container.appendChild(this.el);

    this._track = this.el.querySelector('.loader-track');
    this._bar = this.el.querySelector('.loader-bar');
    this._pct = this.el.querySelector('.loader-pct');
  }

  setProgress(fraction) {
    const percent = Math.round(Math.min(1, Math.max(0, fraction || 0)) * 100);
    this._bar.style.width = `${percent}%`;
    this._pct.textContent = `${percent}%`;
    this._track.setAttribute('aria-valuenow', String(percent));
  }

  /**
   * Report progress through one stage of `LOAD_STAGES`. The bar only ever moves
   * forward: a late tick from an earlier stage, or a stage reported out of order,
   * leaves it where it is. An unknown stage is ignored.
   */
  stage(name, fraction) {
    const p = stageProgress(name, fraction);
    if (p === null) return;
    this._max = Math.max(this._max, p);
    this.setProgress(this._max);
  }

  hide() {
    if (this.failed) return;
    this.setProgress(1);
    this.el.classList.add('hidden');
    this._removeTimer = setTimeout(() => this.el.remove(), 800);
  }

  /**
   * Replace the progress bar with an explanation, a Reload button and the source.
   *
   * Before this, a boot that threw left the bar frozen at whatever it had reached,
   * with the reason only in the console. Now the visitor is told which of three
   * things went wrong, in words, with the error's own text underneath for anyone
   * reporting it. Built with `textContent` throughout: the detail is an error
   * message, which can quote a URL, and is never parsed as markup.
   *
   * `role="alert"` makes a screen reader announce the card when it appears, and
   * the Reload button takes focus, so Enter or Space is the whole recovery.
   *
   * @returns {string} the kind of failure that was shown
   */
  fail(err) {
    const kind = classifyBootError(err);
    const d = this.doc;
    this.failed = true;
    clearTimeout(this._removeTimer);
    this._removeTimer = null;
    // A failure after hide() would otherwise land on an element on its way out.
    if (!this.el.isConnected) this.container.appendChild(this.el);
    this.el.classList.remove('hidden');
    this.el.setAttribute('role', 'alert');

    const make = (tag, className, text) => {
      const node = d.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    };

    const card = make('div', 'loader-fail');
    card.dataset.kind = kind;
    card.appendChild(make('h1', '', "The museum couldn't open"));
    card.appendChild(make('p', 'loader-fail-msg', BOOT_ERROR_MESSAGES[kind]));
    const detail = bootErrorDetail(err);
    if (detail) card.appendChild(make('p', 'loader-detail', detail));

    const reload = make('button', 'loader-reload', 'Reload');
    reload.type = 'button';
    reload.addEventListener('click', () => this._reload());
    card.appendChild(reload);

    const links = make('p', 'loader-links', 'The source is on ');
    const github = make('a', '', 'GitHub');
    github.href = GITHUB_URL;
    github.target = '_blank';
    github.rel = 'noopener noreferrer';
    links.appendChild(github);
    links.appendChild(d.createTextNode('.'));
    card.appendChild(links);

    this.el.replaceChildren(card);
    reload.focus({ preventScroll: true });
    return kind;
  }
}
