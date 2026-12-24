import { FOCUS } from '../core/Input.js';
import { onTouch } from '../core/ShellGate.js';
import { dockDistanceForAspect, V_FOV_DEG } from '../core/DockFraming.js';
import { BRIEFINGS } from '../exhibits/briefings.js';
import { EXHIBITS, exhibitById } from '../site/catalogue.js';
import plan from '../site/plan.json' with { type: 'json' };
import { onPicture } from '../world/Arrival.js';
import { WING_IDENTITIES, WING_ORDER } from '../world/wingIdentities.js';

/** The two-minute tour: five rooms, five different questions, in walking order. */
export const TOUR = Object.freeze([
  'expression-parser', 'maze-explorer', 'spell-checker', 'music-box', 'tic-tac-toe',
]);

/** Milliseconds the screen takes to go to colour, and to come back. */
const VEIL_MS = 260;
/** Between the keys the tour presses for the visitor. */
const KEY_MS = 170;
/** How far a visitor walks before the first instructions have done their job, in metres. */
const LEARNT_M = 2.5;

/** The tour never draws an exhibit smaller than this share of its usual size. */
const SMALLEST = 0.62;

/**
 * Pure: the camera's view offset that stands a console `consoleWidth` px wide in the
 * middle of what the tour's card leaves of the window, drawn smaller if it has to be.
 */
export function besideCard({ width, height, card, consoleWidth }) {
  const scale = Math.min(1, Math.max(SMALLEST, (width - card) / consoleWidth));
  return { full: [width * scale, height * scale], x: (width * scale - width - card) / 2, y: (height * scale - height) / 2 };
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const STYLE = `
  #guide-button { position: fixed; top: 14px; right: 58px; z-index: 8; height: 34px; padding: 0 12px;
    font: 400 14px/1 'Inter', system-ui, sans-serif; background: #f1f2ef; color: #24272b; border: 0; cursor: pointer; }
  #guide-button:hover { background: #ffa51f; }
  #guide-button:focus-visible, #tour button:focus-visible { outline: 3px solid #ffa51f; outline-offset: 2px; }
  #guide { width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0; border: 0;
    background: #ffa51f; color: #24272b; font: 400 16px/1.4 'Inter', system-ui, sans-serif; overflow: hidden; }
  #guide[open] { display: grid; grid-template-columns: minmax(17rem, 25rem) 1fr; }
  #guide h1 { font-size: clamp(2.4rem, 4.4vw, 4.4rem); line-height: .95; letter-spacing: -.05em; font-weight: 400; margin: 0; }
  #guide h2 { font-size: .9rem; font-weight: 400; color: #545a60; margin: 1.2rem 0 .15rem; }
  #guide button { font: inherit; color: inherit; cursor: pointer; }
  #guide :focus-visible { outline: 3px solid #24272b; outline-offset: 2px; }
  .guide-list { background: #f1f2ef; padding: 2rem 2rem 2.5rem calc(2rem + env(safe-area-inset-left)); overflow-y: auto; }
  .guide-list ul { list-style: none; margin: 0; padding: 0; }
  .guide-list li button { display: block; width: 100%; text-align: left; background: none; border: 0; padding: .28rem 0;
    font-size: 1.15rem; letter-spacing: -.015em; }
  .guide-list li button:hover, .guide-list li button:focus-visible { text-decoration: underline; text-underline-offset: .2em; }
  .guide-list li small { float: right; font-size: .85rem; letter-spacing: 0; color: #545a60; }
  .guide-tour { display: block; width: 100%; margin-top: 1.4rem; padding: .85em 1.1em; background: #24272b; color: #fff !important; border: 0; text-align: left; }
  .guide-tour:hover { background: #000; }
  .guide-map { position: relative; overflow: hidden; }
  .guide-picture { position: absolute; width: min(116%, 170vh); aspect-ratio: 16 / 9; left: 50%; top: 52%; transform: translate(-50%, -50%); }
  .guide-picture img { width: 100%; height: 100%; display: block; filter: drop-shadow(-1vw 1.9vw 0 rgb(196 98 0 / .42)); }
  .guide-pin { position: absolute; width: 30px; height: 30px; padding: 0; background: none; border: 0; transform: translate(-50%, -50%); }
  .guide-pin::before { content: ''; position: absolute; inset: 9px; border-radius: 50%; background: #24272b; border: 2px solid #fff; transition: inset .15s; }
  .guide-pin.lit { z-index: 2; }
  .guide-pin.lit::before { inset: 5px; }
  .guide-pin span, .guide-you span { position: absolute; bottom: 90%; left: 50%; transform: translateX(-50%); white-space: nowrap;
    background: #24272b; color: #fff; padding: .4em .65em; line-height: 1; visibility: hidden; }
  .guide-pin.lit span { visibility: visible; }
  .guide-you { position: absolute; width: 18px; height: 18px; border-radius: 50%; background: #fff; border: 5px solid #1f6076;
    transform: translate(-50%, -50%); z-index: 1; }
  .guide-you span { visibility: visible; background: #1f6076; bottom: 170%; }
  .guide-close { position: absolute; top: 14px; right: calc(14px + env(safe-area-inset-right)); background: #24272b; color: #fff !important; border: 0; padding: .7em 1.1em; }
  .guide-close:hover { background: #000; }
  #veil { position: fixed; inset: 0; z-index: 7; background: #ffa51f; opacity: 0; pointer-events: none; transition: opacity ${VEIL_MS}ms ease; }
  #veil.on { opacity: 1; }
  #tour { position: fixed; left: calc(20px + env(safe-area-inset-left)); top: 20px; z-index: 8; width: min(21rem, 30vw); box-sizing: border-box; padding: 1.3rem 1.4rem 1.4rem;
    background: #f1f2ef; color: #24272b; font: 400 clamp(13px, 1.15vw, 17px)/1.45 'Inter', system-ui, sans-serif; }
  #tour[hidden], #hint[hidden] { display: none; }
  #tour h2 { font-size: 1.65em; line-height: 1.05; letter-spacing: -.035em; font-weight: 400; margin: 0 0 .5em; }
  #tour p { margin: 0 0 1em; }
  #tour button { font: inherit; padding: .6em .9em; border: 2px solid #24272b; background: #24272b; color: #fff; cursor: pointer; margin: 0 .4em .4em 0; }
  #tour button:hover { background: #000; }
  #tour .tour-end { background: none; color: inherit; }
  #hint { position: fixed; left: 50%; bottom: 34px; transform: translateX(-50%); z-index: 7; margin: 0; padding: .8em 1.2em; white-space: nowrap;
    background: #f1f2ef; color: #24272b; font: 400 16px/1.3 'Inter', system-ui, sans-serif; transition: opacity .5s ease; pointer-events: none; }
  #hint.done { opacity: 0; }
  #hint kbd { font: inherit; background: #24272b; color: #fff; padding: .15em .5em; margin-right: .1em; }
  #hint span { margin-left: 1.6em; }
  html[data-reduced-motion='true'] :is(#veil, #hint, .guide-pin::before) { transition: none; }`;

const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
};

/**
 * Getting about without walking: a map of the building (G, or the corner button)
 * that takes the visitor to any exhibit, a short tour that operates five of them,
 * and the first instructions, which leave once they have been followed.
 *
 * DOM rather than geometry because all three have to be reachable from anywhere, by
 * keyboard, and readable by a screen reader. The map is a native modal <dialog>, so
 * the browser keeps focus inside it and hands it back on close.
 */
export class Guide {
  constructor({ container, app }) {
    this.app = app;
    this._at = null; // the tour stop, or null when no tour is running
    this._moving = false;
    this._sites = new Map(app.registry.all.map((e) => [e.id, e]));

    document.head.append(el('style', {}, STYLE));
    this.button = el('button', { id: 'guide-button', type: 'button', title: 'Map and tour (G)', onclick: () => this.open() }, 'Map');
    this.veil = el('div', { id: 'veil' });
    this.dialog = this._buildDialog();
    this.card = el('section', { id: 'tour', 'aria-label': 'Tour', hidden: '' });
    this.hint = el('p', { id: 'hint', hidden: '' });
    this.hint.innerHTML = onTouch()
      ? 'Walk with the stick <span></span>Drag to look <span></span>Map to go anywhere'
      : '<kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> to walk <span></span>Mouse to look <span></span><kbd>G</kbd> for the map';
    container.append(this.button, this.veil, this.card, this.hint, this.dialog);

    app.engine.onResize.on(() => this._frame());
    app.input.onGuide.on(() => this.open());
    // Escape at a tour stop steps back from the exhibit, and that is the end of the tour.
    app.interaction.onRelease.on(() => { if (!this._moving) this.endTour(); });
  }

  _buildDialog() {
    this.pins = new Map();
    const light = (id, on) => this.pins.get(id).classList.toggle('lit', on);
    const go = (id) => () => { this.dialog.close(); this.visit(id); };
    const over = (id) => ({
      onmouseenter: () => light(id, true), onmouseleave: () => light(id, false),
      onfocus: () => light(id, true), onblur: () => light(id, false),
    });
    this._marks = new Map(EXHIBITS.map(({ id }) => [id, el('small')]));
    const rooms = [{ wing: 'atrium', question: 'Where does everyone start?' },
      ...WING_ORDER.map((wing) => ({ wing, question: WING_IDENTITIES[wing].question }))];

    const list = el('div', { class: 'guide-list' },
      el('h1', { id: 'guide-title' }, 'Where to?'),
      el('button', { type: 'button', class: 'guide-tour', autofocus: '', onclick: () => { this.dialog.close(); this.startTour(); } }, 'Take the two-minute tour'),
      ...rooms.flatMap(({ wing, question }) => [el('h2', {}, question),
        el('ul', {}, ...EXHIBITS.filter((e) => e.wing === wing).map(({ id, title }) => el('li', {},
          el('button', { type: 'button', onclick: go(id), ...over(id) }, title, this._marks.get(id)))))]));

    // The list is the real control; the pins are the same thing to point at.
    this.you = el('div', { class: 'guide-you' }, el('span', {}, 'You'));
    const picture = el('div', { class: 'guide-picture' }, el('img', { src: './site/building.webp', alt: '' }), this.you);
    for (const { id, title } of EXHIBITS) {
      const pin = el('button', {
        type: 'button', class: 'guide-pin', tabindex: '-1', style: `left:${plan[id][0]}%;top:${plan[id][1]}%`, onclick: go(id), ...over(id),
      }, el('span', {}, title));
      this.pins.set(id, pin);
      picture.append(pin);
    }
    return el('dialog', {
      id: 'guide', 'aria-labelledby': 'guide-title',
      onclose: () => this.app.input.setFocus(FOCUS.WORLD),
      // Escape and G close the map here, and must not reach the museum as well.
      onkeydown: (e) => { e.stopPropagation(); if (e.code === 'KeyG') this.dialog.close(); },
    }, list, el('div', { class: 'guide-map', 'aria-hidden': 'true' }, picture),
    el('button', { type: 'button', class: 'guide-close', onclick: () => this.dialog.close() }, 'Close'));
  }

  open() {
    const { pauseMenu, interaction, ledger, character, input, arrival } = this.app;
    if (this.dialog.open || this._moving || pauseMenu.isOpen) return;
    arrival.end();
    this.endTour();
    interaction.release();
    for (const [id, mark] of this._marks) mark.textContent = ledger.has(id) ? 'Tried' : '';
    const [x, y] = onPicture(character.position);
    this.you.style.left = `${x}%`;
    this.you.style.top = `${y}%`;
    this.dialog.showModal();
    input.setFocus(FOCUS.MENU);
  }

  /** Go and stand at an exhibit, behind a moment of colour. */
  async visit(id) {
    const exhibit = this._sites.get(id);
    if (!exhibit || this._moving) return;
    this._moving = true;
    this.veil.classList.add('on');
    await wait(VEIL_MS);
    this.app.interaction.jumpTo(exhibit);
    // The room it is in has to be shown, and drawn once, before the colour lifts.
    await this._step();
    await this._step();
    this.veil.classList.remove('on');
    this._moving = false;
  }

  get touring() { return this._at !== null; }

  _step() {
    return new Promise((resolve) => { this.app.loop.onRender.once(resolve); });
  }

  startTour() {
    this._goTo(0);
  }

  endTour() {
    if (this._at === null) return;
    this._at = null;
    this.app.engine.camera.clearViewOffset();
    this.card.hidden = true;
    if (this.card.contains(document.activeElement)) document.activeElement.blur();
  }

  async _goTo(stop) {
    if (this._moving) return;
    this._at = stop;
    const id = TOUR[stop];
    await this.visit(id);
    if (this._at !== stop) return;
    this._showCard(stop);
    this.app.interaction.engage(this._sites.get(id));
    this._operate(stop);
  }

  _showCard(stop) {
    const id = TOUR[stop];
    const next = TOUR[stop + 1];
    const leave = () => { this.endTour(); this.app.interaction.release(); };
    const forward = next
      ? el('button', { type: 'button', onclick: () => this._goTo(stop + 1) }, `Next: ${exhibitById(next).title}`)
      : el('button', { type: 'button', onclick: leave }, 'Look around on your own');
    this.card.replaceChildren(
      el('h2', {}, exhibitById(id).title), el('p', {}, BRIEFINGS[id].concept), forward,
      ...(next ? [el('button', { type: 'button', class: 'tour-end', onclick: leave }, 'End the tour')] : []),
    );
    this.card.hidden = false;
    this._frame();
    forward.focus({ preventScroll: true });
  }

  _frame() {
    if (this.card.hidden) return;
    const { innerWidth: width, innerHeight: height } = window;
    const { dockPosition: from, dockLookAt: to, frameWidth } = this._sites.get(TOUR[this._at]);
    const distance = dockDistanceForAspect({
      baseDistance: Math.hypot(from.x - to.x, from.z - to.z), frameWidth, aspect: width / height,
    });
    const consoleWidth = (frameWidth * height) / (2 * distance * Math.tan((V_FOV_DEG * Math.PI) / 360));
    const { full, x, y } = besideCard({ width, height, card: this.card.getBoundingClientRect().right, consoleWidth });
    this.app.engine.camera.setViewOffset(...full, x, y, width, height);
  }

  /** Press the exhibit's own keys once the camera has arrived, as a visitor would. */
  async _operate(stop) {
    const { interaction } = this.app;
    while (this._at === stop && interaction.state === 'docking') await this._step();
    for (const key of exhibitById(TOUR[stop]).demo) {
      await wait(KEY_MS);
      if (this._at !== stop || interaction.state !== 'docked') return;
      document.dispatchEvent(new KeyboardEvent('keydown', { key, code: key }));
    }
  }

  /** The first instructions, until the visitor has walked a little way or used an exhibit. */
  teach() {
    this.hint.hidden = false;
    const from = { ...this.app.character.position };
    const off = this.app.loop.onFixed.on(() => {
      const { x, z } = this.app.character.position;
      if (this.app.interaction.state === 'free' && Math.hypot(x - from.x, z - from.z) < LEARNT_M) return;
      off();
      this.hint.classList.add('done');
      setTimeout(() => { this.hint.hidden = true; }, 600);
    });
  }
}
