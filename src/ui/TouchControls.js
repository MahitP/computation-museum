import { DOCK } from '../core/Interaction.js';
import { keysOf, sentence } from '../ui3d/ControlLegend.js';

/** How far the thumb travels from the stick's centre to full speed, in CSS px. */
const REACH = 46;
/** Pushed this far of the way, a walk becomes a run. */
const RUN_AT = 0.96;
/** A finger crosses a phone in far fewer pixels than a mouse crosses a desk. */
const LOOK_GAIN = 2.2;
/** The closest a pinch goes at an exhibit. */
const MAX_ZOOM = 3;

const FACES = { '-': '−', '=': '+', ',': '‹', '.': '›', w: '↑', a: '←', s: '↓', d: '→' };
const NAMES = { ENTER: 'Enter', SPACE: ' ' };
const WORDS = { w: 'up', a: 'left', s: 'down', d: 'right', '-': 'less', '=': 'more', ',': 'back', '.': 'forward' };

const expand = (cap) => {
  const range = /^(\d)-(\d)$/.exec(cap);
  if (range) return Array.from({ length: range[2] - range[1] + 1 }, (_, i) => String(Number(range[1]) + i));
  if (cap === 'WASD') return ['a', 'w', 's', 'd'];
  return [NAMES[cap] ?? cap.toLowerCase()];
};

/**
 * Pure: an exhibit's printed legend as buttons, so a touch screen offers exactly the
 * keys the console names. One key takes its action as its face; several share a caption.
 */
export function touchKeys(entries) {
  return entries.map(({ keys, label }) => {
    const caption = sentence(label);
    const codes = keysOf(keys).filter((cap) => cap !== 'TYPE').flatMap(expand);
    if (codes.length === 1) return { caption: '', keys: [{ key: codes[0], face: caption, name: caption }] };
    return {
      caption,
      keys: codes.map((key) => ({ key, face: FACES[key] ?? key, name: `${caption} ${WORDS[key] ?? key}` })),
    };
  });
}

/** Pure: a thumb's offset from the stick's centre as a movement, and whether it runs. */
export function stickMove(dx, dy) {
  const far = Math.hypot(dx, dy);
  const reach = Math.min(1, far / REACH);
  // A resting thumb is never perfectly still.
  if (reach < 0.12) return { x: 0, z: 0, run: false };
  return { x: (dx / far) * reach, z: (dy / far) * reach, run: reach >= RUN_AT };
}

/**
 * Pure: where a `w` by `h` screen looks in the console's picture, kept inside its edges.
 * `fit` is the picture's size at no zoom as a share of the screen's: it is drawn smaller,
 * at the top, to stand whole above the buttons.
 */
export function clampView({ zoom, x, y }, w, h, fit = 1) {
  const z = Math.min(MAX_ZOOM, Math.max(1, zoom));
  const spare = w * fit * z - w;
  return { zoom: z, x: spare <= 0 ? spare / 2 : Math.min(spare, Math.max(0, x)), y: Math.min(h * fit * (z - 1), Math.max(0, y)) };
}

const STYLE = `
  #touch { position: fixed; inset: 0; z-index: 6; pointer-events: none; font: 400 16px/1.1 'Inter', system-ui, sans-serif; color: #24272b;
    -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent; }
  #touch[data-focus='menu'], [data-arriving] #touch { display: none; }
  #touch > * { position: absolute; }
  #touch [hidden] { display: none !important; }
  #touch button { pointer-events: auto; touch-action: manipulation; font: inherit; color: inherit; background: #f1f2ef; border: 0; min-width: 44px; min-height: 44px; padding: 0 14px; }
  #touch button:active, #touch .touch-use { background: #ffa51f; }
  #touch .touch-stick { left: calc(22px + env(safe-area-inset-left)); bottom: calc(22px + env(safe-area-inset-bottom)); width: 124px; height: 124px;
    border-radius: 50%; pointer-events: auto; touch-action: none; background: rgb(241 242 239 / .5); border: 2px solid rgb(36 39 43 / .3); box-sizing: border-box; }
  #touch .touch-stick i { position: absolute; inset: 32px; border-radius: 50%; background: #24272b; }
  #touch .touch-right { right: calc(22px + env(safe-area-inset-right)); bottom: calc(22px + env(safe-area-inset-bottom)); display: flex; gap: 10px; align-items: end; }
  #touch .touch-right button { min-height: 60px; padding: 0 20px; }
  #touch .touch-back { left: calc(14px + env(safe-area-inset-left)); top: calc(14px + env(safe-area-inset-top)); }
  #touch .touch-keys { left: 0; right: 0; bottom: 0; display: flex; flex-wrap: wrap; justify-content: center; gap: 8px 14px;
    padding: 8px calc(10px + env(safe-area-inset-right)) calc(8px + env(safe-area-inset-bottom)) calc(10px + env(safe-area-inset-left)); }
  #touch .touch-keys div { display: flex; align-items: center; gap: 3px; }
  #touch .touch-keys span { background: #24272b; color: #fff; padding: 0 10px; font-size: 14px; align-self: stretch; display: grid; place-items: center; }
  #touch .touch-keys button { padding: 0 11px; }
  #touch input { pointer-events: auto; font: inherit; width: min(18rem, 46vw); height: 44px; box-sizing: border-box; padding: 0 12px; border: 0; border-radius: 0;
    background: #f1f2ef; color: inherit; -webkit-user-select: text; user-select: text; }
  #touch :focus-visible { outline: 3px solid #ffa51f; outline-offset: 2px; }
  body:has(#tour:not([hidden])) #touch :is(.touch-keys, .touch-back) { display: none; }
  [data-touch] :is(#guide-button, #sound-toggle) { height: 44px; top: calc(14px + env(safe-area-inset-top)); }
  [data-touch] #sound-toggle { width: 44px; right: calc(14px + env(safe-area-inset-right)); }
  [data-touch] #guide-button { right: calc(68px + env(safe-area-inset-right)); padding: 0 16px; }
  [data-touch] #hint { left: calc(14px + env(safe-area-inset-left)); top: calc(14px + env(safe-area-inset-top)); bottom: auto; transform: none; font-size: 15px; }
  #touch .touch-menu { top: calc(14px + env(safe-area-inset-top)); right: calc(136px + env(safe-area-inset-right)); }`;

const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
};

/** The same key events the exhibits already take, which is how the guide's tour drives them. */
const press = (key, code = key) => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, code }));
  document.dispatchEvent(new KeyboardEvent('keyup', { key, code }));
};

/**
 * The museum by thumb: a stick to walk (pushed right out, to run), a drag to look, a
 * button for the exhibit in reach, and at an exhibit a button for each key its console
 * prints. A pinch there magnifies the picture, which is what makes a console built to
 * be read on a laptop readable on a phone.
 */
export class TouchControls {
  constructor({ container, app }) {
    this.app = app;
    this._fingers = new Map();
    this._view = { zoom: 1, x: 0, y: 0 };
    document.head.append(el('style', {}, STYLE));

    this.knob = el('i');
    this.stick = el('div', { class: 'touch-stick', 'aria-hidden': 'true' }, this.knob);
    this.use = el('button', { type: 'button', class: 'touch-use', hidden: '', onclick: () => press('e', 'KeyE') });
    this.jump = el('button', { type: 'button', onclick: () => press(' ', 'Space') }, 'Jump');
    this.right = el('div', { class: 'touch-right' }, this.use, this.jump);
    this.back = el('button', { type: 'button', class: 'touch-back', hidden: '', onclick: () => press('Escape') }, 'Step back');
    this.keys = el('div', { class: 'touch-keys', hidden: '' });
    this.menu = el('button', { type: 'button', class: 'touch-menu', onclick: () => app.pauseMenu.open() }, 'Menu');
    this.el = el('div', { id: 'touch', 'data-focus': 'world' }, this.stick, this.right, this.menu, this.back, this.keys);
    container.append(this.el);

    this._bindStick();
    this._bindCanvas(app.engine.renderer.domElement);
    app.input.onFocusChange.on(({ focus }) => { this.el.dataset.focus = focus; this._letGo(); });
    app.interaction.onEngage.on(({ exhibit }) => this._showKeys(exhibit));
    app.interaction.onRelease.on(() => this._showWalk());
    app.loop.onFixed.on(() => this._offer());
    app.engine.onResize.on(() => this._applyView());
  }

  /** The button names the exhibit in reach, so it says what it will do. */
  _offer() {
    const { interaction } = this.app;
    const near = interaction.state === DOCK.FREE ? interaction.candidate : null;
    if (near === this._near) return;
    this._near = near;
    this.use.hidden = near === null;
    if (near) this.use.textContent = `Use ${near.title}`;
  }

  _bindStick() {
    let finger = null;
    const move = (e) => {
      if (e.pointerId !== finger) return;
      const box = this.stick.getBoundingClientRect();
      const { x, z, run } = stickMove(e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2);
      this.app.input.setStick({ x, z }, run);
      this.knob.style.transform = `translate(${x * REACH}px, ${z * REACH}px)`;
    };
    const end = (e) => { if (e.pointerId === finger) this._letGo(); };
    this._letGo = () => {
      finger = null;
      this.app.input.setStick({ x: 0, z: 0 }, false);
      this.knob.style.transform = '';
    };
    this.stick.addEventListener('pointerdown', (e) => {
      if (finger !== null) return;
      finger = e.pointerId;
      this.stick.setPointerCapture(finger);
      move(e);
    });
    this.stick.addEventListener('pointermove', move);
    this.stick.addEventListener('pointerup', end);
    this.stick.addEventListener('pointercancel', end);
  }

  /** Walking, a drag turns the view. At an exhibit two fingers magnify it, and one moves about in it. */
  _bindCanvas(canvas) {
    const fingers = this._fingers;
    const spread = () => {
      const [a, b] = [...fingers.values()];
      return { far: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      const was = fingers.get(e.pointerId);
      if (!was) return;
      const docked = this.app.interaction.state !== DOCK.FREE;
      const before = fingers.size === 2 ? spread() : null;
      const now = { x: e.clientX, y: e.clientY };
      fingers.set(e.pointerId, now);
      if (!docked) {
        if (fingers.size === 1) this.app.input.look((now.x - was.x) * LOOK_GAIN, (now.y - was.y) * LOOK_GAIN);
        return;
      }
      const view = this._view;
      if (before) {
        const after = spread();
        const zoom = clampView({ ...view, zoom: view.zoom * (after.far / Math.max(1, before.far)) }, 1, 1).zoom;
        // Whatever was between the fingers stays between them.
        view.x = ((view.x + before.x) * zoom) / view.zoom - after.x;
        view.y = ((view.y + before.y) * zoom) / view.zoom - after.y;
        view.zoom = zoom;
      } else if (fingers.size === 1) {
        view.x -= now.x - was.x;
        view.y -= now.y - was.y;
      }
      this._applyView();
    });
    const lift = (e) => fingers.delete(e.pointerId);
    canvas.addEventListener('pointerup', lift);
    canvas.addEventListener('pointercancel', lift);
  }

  _applyView() {
    if (this.app.interaction.state === DOCK.FREE || this.app.guide.touring) return;
    const { innerWidth: w, innerHeight: h } = window;
    const fit = 1 - this.keys.offsetHeight / h;
    const { zoom, x, y } = Object.assign(this._view, clampView(this._view, w, h, fit));
    this.app.engine.camera.setViewOffset(w * fit * zoom, h * fit * zoom, x, y, w, h);
  }

  _showKeys(exhibit) {
    this._near = undefined;
    this.stick.hidden = true;
    this.right.hidden = true;
    this.back.hidden = false;
    const entries = [];
    exhibit.group.traverse((node) => { if (node.userData.legend) entries.push(...node.userData.legend); });
    const button = ({ key, face, name }) => el('button', { type: 'button', 'aria-label': name, onclick: () => (key === 'Enter' ? this._enter() : press(key)) }, face);
    this.field = exhibit.typed ? this._typing(exhibit.typed) : null;
    this.keys.replaceChildren(
      ...(this.field ? [this.field] : []),
      ...touchKeys(entries.length ? entries : [{ keys: '[ENTER]', label: 'RUN' }])
        .map(({ caption, keys }) => el('div', {}, ...(caption ? [el('span', { 'aria-hidden': 'true' }, caption)] : []), ...keys.map(button))),
    );
    this.keys.hidden = false;
    Object.assign(this._view, { zoom: 1, x: 0, y: 0 });
    this._applyView();
  }

  _typing(label) {
    return el('input', {
      type: 'text', 'aria-label': label, placeholder: label, maxlength: '32', enterkeyhint: 'go',
      autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false',
      // The field's own keys are the field's: the museum listens on the document.
      onkeydown: (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') this._enter();
      },
    });
  }

  /**
   * Enter, with whatever is in the text field put on the console first, in place of what
   * it held. In two steps: a console handed both at once types before it rubs out.
   */
  _enter() {
    const text = this.field?.value;
    if (!text) { press('Enter'); return; }
    this.field.value = '';
    this.field.blur();
    for (let i = 0; i < 64; i += 1) press('Backspace');
    this.app.loop.onFixed.once(() => {
      for (const letter of text) press(letter);
      press('Enter');
    });
  }

  _showWalk() {
    this.stick.hidden = false;
    this.right.hidden = false;
    this.back.hidden = true;
    this.keys.hidden = true;
    this.keys.replaceChildren();
    this.app.engine.camera.clearViewOffset();
  }
}
