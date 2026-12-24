import {
  describe, it, expect, vi, beforeEach, afterEach,
} from 'vitest';
import { PauseMenu } from '../../src/ui/PauseMenu.js';
import { FOCUS } from '../../src/core/Input.js';
import { Signal } from '../../src/core/Signals.js';
import { MotionPreference } from '../../src/core/Motion.js';
import { AudioSettings } from '../../src/audio/AudioSettings.js';

/**
 * Just enough DOM for PauseMenu, which builds itself from `document` and finds its
 * parts with querySelector. The suite runs in Node, so this stands in for a browser:
 * each selector gets one element, parented to the menu so `contains` and focus behave,
 * and events go only where they are dispatched — a test that wants a click to have
 * bubbled to the backdrop says so by dispatching it there with the inner target.
 */
class FakeElement {
  constructor(doc, tag) {
    this.doc = doc;
    this.tagName = tag.toUpperCase();
    this.parent = null;
    this.dataset = {};
    this.textContent = '';
    this.innerHTML = '';
    this.checked = false;
    this.value = '';
    this.disabled = false;
    this._attrs = new Map();
    this._handlers = new Map();
    this._bySelector = new Map();
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    };
  }

  addEventListener(type, fn) {
    if (!this._handlers.has(type)) this._handlers.set(type, []);
    this._handlers.get(type).push(fn);
  }

  dispatch(type, event = {}) {
    for (const fn of this._handlers.get(type) ?? []) fn({ target: this, ...event });
  }

  appendChild(child) { child.parent = this; return child; }

  _child(selector, setup) {
    if (!this._bySelector.has(selector)) {
      const el = this.appendChild(new FakeElement(this.doc, 'div'));
      setup?.(el);
      this._bySelector.set(selector, el);
    }
    return this._bySelector.get(selector);
  }

  querySelector(selector) { return this._child(selector); }

  querySelectorAll(selector) {
    if (selector === '[data-quality]') {
      return ['auto', 'low', 'medium', 'high']
        .map((choice) => this._child(`quality:${choice}`, (el) => { el.dataset.quality = choice; }));
    }
    if (selector === '[data-bus]') {
      return ['master', 'music', 'effects'].map((bus) => this._child(`#vol-${bus}`, (el) => { el.dataset.bus = bus; }));
    }
    return [];
  }

  setAttribute(k, v) { this._attrs.set(k, String(v)); }

  getAttribute(k) { return this._attrs.get(k) ?? null; }

  contains(node) {
    for (let n = node; n; n = n.parent) if (n === this) return true;
    return false;
  }

  focus() { this.doc.activeElement = this; }

  blur() { if (this.doc.activeElement === this) this.doc.activeElement = this.doc.body; }
}

function fakeDocument() {
  const doc = { exitPointerLock: vi.fn() };
  doc.createElement = (tag) => new FakeElement(doc, tag);
  doc.head = new FakeElement(doc, 'head');
  doc.body = new FakeElement(doc, 'body');
  doc.documentElement = new FakeElement(doc, 'html');
  doc.activeElement = doc.body;
  return doc;
}

describe('PauseMenu', () => {
  let saved;
  let calls;
  let input;
  let menu;

  beforeEach(() => {
    saved = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', {
      value: fakeDocument(), configurable: true, writable: true,
    });
    calls = [];
    input = {
      setFocus: vi.fn((f) => calls.push(`setFocus:${f}`)),
      requestPointerLock: vi.fn(() => calls.push('requestPointerLock')),
    };
    menu = new PauseMenu({
      container: document.body,
      input,
      quality: { tier: 'medium', setTier: vi.fn() },
      ledger: { count: 2 },
    });
  });

  afterEach(() => {
    if (saved) Object.defineProperty(globalThis, 'document', saved);
    else delete globalThis.document;
  });

  it('opens once however many times it is asked, so a doubled Escape leaves it open', () => {
    // Under pointer lock one Escape can arrive as a lock loss and as a keydown; the
    // fixed step asks for the menu on each.
    menu.open();
    menu.open();
    expect(menu.isOpen).toBe(true);
    expect(menu.el.classList.contains('open')).toBe(true);
    expect(input.setFocus.mock.calls).toEqual([[FOCUS.MENU]]);
    expect(menu.el.querySelector('.pause-progress').textContent).toBe('2 exhibits operated.');
  });

  it('leaves releasing the pointer to Input, which marks the exit as its own', () => {
    // A second, unmarked exitPointerLock here would be indistinguishable from Escape.
    menu.open();
    expect(document.exitPointerLock).not.toHaveBeenCalled();
  });

  it('Resume closes the menu and then takes the pointer back inside the same click', () => {
    menu.open();
    calls.length = 0;
    menu.el.querySelector('.pause-close').dispatch('click');
    expect(menu.isOpen).toBe(false);
    expect(calls).toEqual([`setFocus:${FOCUS.WORLD}`, 'requestPointerLock']);
  });

  it('a click on the backdrop resumes too, and a click inside the panel does not', () => {
    menu.open();
    const panel = menu.el.querySelector('.pause-panel');
    menu.el.dispatch('click', { target: panel }); // bubbled up from inside the panel
    expect(menu.isOpen).toBe(true);
    expect(input.requestPointerLock).not.toHaveBeenCalled();

    // On the backdrop itself: down, up and click.
    menu.el.dispatch('pointerdown');
    menu.el.dispatch('pointerup');
    menu.el.dispatch('click');
    expect(menu.isOpen).toBe(false);
    expect(input.requestPointerLock).toHaveBeenCalledTimes(1);
  });

  it('a press that starts or ends inside the panel does not resume, though its click lands on the backdrop', () => {
    // A click goes to the nearest element both ends of the press share, so a drag
    // between the panel and the backdrop clicks #pause itself.
    menu.open();
    const button = menu.el.querySelector('[data-quality="low"]');
    // Down on a Display button, dragged off onto the backdrop to cancel it, released.
    menu.el.dispatch('pointerdown', { target: button });
    menu.el.dispatch('pointerup');
    menu.el.dispatch('click');
    expect(menu.isOpen).toBe(true);
    // A text selection the other way: from the backdrop, released over the byline.
    const byline = menu.el.querySelector('.pause-by');
    menu.el.dispatch('pointerdown');
    menu.el.dispatch('pointerup', { target: byline });
    menu.el.dispatch('click');
    expect(menu.isOpen).toBe(true);
    // A click with no press behind it (none recorded since the last) is not one either.
    menu.el.dispatch('click');
    expect(menu.isOpen).toBe(true);
    expect(input.requestPointerLock).not.toHaveBeenCalled();
  });

  it('takes keyboard focus off a control inside the menu as it closes', () => {
    // Input leaves keys on a focused control alone, so a Resume button that kept focus
    // after the menu hid would swallow W, A, S, D and Space.
    menu.open();
    const resume = menu.el.querySelector('.pause-close');
    resume.focus();
    menu.close();
    expect(document.activeElement).toBe(document.body);
  });

  it('leaves focus that is outside the menu where it is', () => {
    const elsewhere = document.body.appendChild(new FakeElement(document, 'button'));
    menu.open();
    elsewhere.focus();
    menu.close();
    expect(document.activeElement).toBe(elsewhere);
  });

  it('does nothing when closed while already closed, so it cannot yank focus out of an exhibit', () => {
    menu.close();
    expect(input.setFocus).not.toHaveBeenCalled();
  });

  it('still toggles open and closed', () => {
    menu.toggle();
    expect(menu.isOpen).toBe(true);
    menu.toggle();
    expect(menu.isOpen).toBe(false);
    expect(input.setFocus.mock.calls).toEqual([[FOCUS.MENU], [FOCUS.WORLD]]);
  });
});

/** The slice of AudioBus the menu uses, over real settings so syncs read real values. */
function fakeAudio({ supported = true, settings = new AudioSettings({ storage: null }) } = {}) {
  const save = vi.spyOn(settings, 'save');
  const audio = {
    supported,
    settings,
    onChange: new Signal('test:audio'),
    setVolume: vi.fn((bus, v) => settings.setVolume(bus, v)),
    setMuted: vi.fn((m) => settings.setMuted(m)),
  };
  settings.onChange.on(() => audio.onChange.emit({}));
  return { audio, save };
}

describe('PauseMenu as a dialog', () => {
  let saved;
  let input;

  beforeEach(() => {
    saved = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', {
      value: fakeDocument(), configurable: true, writable: true,
    });
    input = { setFocus: vi.fn(), requestPointerLock: vi.fn() };
  });

  afterEach(() => {
    if (saved) Object.defineProperty(globalThis, 'document', saved);
    else delete globalThis.document;
  });

  const build = (extra = {}) => new PauseMenu({
    container: document.body,
    input,
    quality: { tier: 'medium', setTier: vi.fn(), onChange: new Signal('test:quality') },
    ledger: { count: 0 },
    ...extra,
  });

  it('is a labelled modal dialog', () => {
    const menu = build();
    expect(menu.el.getAttribute('role')).toBe('dialog');
    expect(menu.el.getAttribute('aria-modal')).toBe('true');
    expect(menu.el.getAttribute('aria-labelledby')).toBe('pause-title');
    expect(menu.el.innerHTML).toMatch(/<h1 id="pause-title">/);
  });

  it('lists every key the museum answers to, including turn, pitch and sound', () => {
    const { innerHTML } = build().el;
    expect(innerHTML).toMatch(/<dt>, and \.<\/dt><dd>Turn without a mouse<\/dd>/);
    expect(innerHTML).toMatch(/<dt>Page Up, Down<\/dt><dd>Look up, look down<\/dd>/);
    expect(innerHTML).toMatch(/<dt>M<\/dt><dd>Sound on or off<\/dd>/);
    expect(innerHTML).toMatch(/<dt>G<\/dt><dd>Map and tour<\/dd>/);
  });

  it('has a Sound section with mute, three sliders and the music credit', () => {
    const { innerHTML } = build({ audio: fakeAudio().audio }).el;
    expect(innerHTML).toMatch(/<h2 id="pause-sound-h">Sound<\/h2>/);
    expect(innerHTML).toMatch(/id="pause-mute"/);
    for (const bus of ['master', 'music', 'effects']) {
      expect(innerHTML).toMatch(new RegExp(`<label for="vol-${bus}">`));
      expect(innerHTML).toMatch(new RegExp(`id="vol-${bus}" data-bus="${bus}" min="0" max="100" step="5"`));
    }
    expect(innerHTML).toMatch(/role="group" aria-labelledby="pause-sound-h"/);
    expect(innerHTML).toMatch(/The music was written in code for this building/);
  });

  it('says so, and offers no controls, where sound is not available', () => {
    const { innerHTML } = build({ audio: fakeAudio({ supported: false }).audio }).el;
    expect(innerHTML).toMatch(/Sound isn't available in this browser\./);
    expect(innerHTML).not.toMatch(/vol-music/);
    expect(build().el.innerHTML).toMatch(/Sound isn't available/); // no bus at all
  });

  it('moves focus onto Resume when it opens, and hands it back when it closes', () => {
    const menu = build();
    const button = document.body.appendChild(new FakeElement(document, 'button'));
    button.focus();
    menu.open();
    expect(document.activeElement).toBe(menu.el.querySelector('.pause-close'));
    menu.close();
    expect(document.activeElement).toBe(button);
  });

  it('hands focus back even after the visitor tabbed elsewhere inside the menu', () => {
    const menu = build();
    const button = document.body.appendChild(new FakeElement(document, 'button'));
    button.focus();
    menu.open();
    menu.el.querySelector('#pause-reduced').focus();
    menu.close();
    expect(document.activeElement).toBe(button);
  });
});

describe('PauseMenu sound controls', () => {
  let saved;
  let input;

  beforeEach(() => {
    saved = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', {
      value: fakeDocument(), configurable: true, writable: true,
    });
    input = { setFocus: vi.fn(), requestPointerLock: vi.fn() };
  });

  afterEach(() => {
    if (saved) Object.defineProperty(globalThis, 'document', saved);
    else delete globalThis.document;
  });

  const build = (audio) => new PauseMenu({
    container: document.body, input, quality: { tier: 'medium', setTier: vi.fn() }, ledger: { count: 0 }, audio,
  });

  it('shows the stored settings: the mute box and each slider in percent', () => {
    const settings = new AudioSettings({ storage: null });
    settings.setVolume('music', 0.35);
    const { audio } = fakeAudio({ settings });
    const menu = build(audio);
    menu.open();
    expect(menu.el.querySelector('#pause-mute').checked).toBe(false);
    expect(menu.el.querySelector('#vol-master').value).toBe('80');
    expect(menu.el.querySelector('#vol-music').value).toBe('35');
    expect(menu.el.querySelector('#vol-music').getAttribute('aria-valuetext')).toBe('35%');
  });

  it('re-syncs when the sound changes from outside the menu (M, the corner button)', () => {
    const { audio } = fakeAudio();
    const menu = build(audio);
    audio.settings.setMuted(true);
    expect(menu.el.querySelector('#pause-mute').checked).toBe(true);
  });

  it('a slider moved sets the volume at once, and saves only when it settles', () => {
    const { audio, save } = fakeAudio();
    const menu = build(audio);
    const slider = menu.el.querySelector('#vol-effects');
    slider.value = '45';
    slider.dispatch('input');
    expect(audio.setVolume).toHaveBeenCalledWith('effects', 0.45);
    expect(slider.getAttribute('aria-valuetext')).toBe('45%');
    expect(save).not.toHaveBeenCalled();
    slider.dispatch('change');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('the mute box mutes through the bus, which remembers it', () => {
    const { audio } = fakeAudio();
    const menu = build(audio);
    const box = menu.el.querySelector('#pause-mute');
    box.checked = true;
    box.dispatch('change');
    expect(audio.setMuted).toHaveBeenCalledWith(true);
  });
});

describe('PauseMenu keeps its other controls in sync', () => {
  let saved;
  let input;

  beforeEach(() => {
    saved = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', {
      value: fakeDocument(), configurable: true, writable: true,
    });
    input = { setFocus: vi.fn(), requestPointerLock: vi.fn() };
  });

  afterEach(() => {
    if (saved) Object.defineProperty(globalThis, 'document', saved);
    else delete globalThis.document;
  });

  it('ticks Reduced motion for a visitor whose OS already asks for it, and follows changes', () => {
    const motion = new MotionPreference({ reduced: true });
    const menu = new PauseMenu({
      container: document.body, input, quality: { tier: 'medium', setTier: vi.fn() }, ledger: { count: 0 }, motion,
    });
    const box = menu.el.querySelector('#pause-reduced');
    expect(box.checked).toBe(true);
    expect(document.documentElement.dataset.reducedMotion).toBe('true');
    motion.setSystem(false);
    expect(box.checked).toBe(false);
    expect(document.documentElement.dataset.reducedMotion).toBe('false');
  });

  it('the Reduced motion box overrides the preference', () => {
    const motion = new MotionPreference({ reduced: false });
    const menu = new PauseMenu({
      container: document.body, input, quality: { tier: 'medium', setTier: vi.fn() }, ledger: { count: 0 }, motion,
    });
    const box = menu.el.querySelector('#pause-reduced');
    box.checked = true;
    box.dispatch('change');
    expect(motion.reduced).toBe(true);
    expect(document.documentElement.dataset.reducedMotion).toBe('true');
  });

  /**
   * One hook for the Display row (the cross-stream contract): Bootstrap wires
   * `onQualityChoice` to `setQualityChoice`, which pins AdaptiveQuality on a
   * tier and unpins it on Auto. A click that set the tier directly was
   * overwritten by the controller's next decision about a second later.
   */
  it('a Display button goes through onQualityChoice when one is given, Auto included', () => {
    const quality = { tier: 'medium', setTier: vi.fn(), onChange: new Signal('q') };
    const onQualityChoice = vi.fn();
    const menu = new PauseMenu({
      container: document.body, input, quality, ledger: { count: 0 }, onQualityChoice,
    });
    const [auto, low] = menu.el.querySelectorAll('[data-quality]');
    low.dispatch('click');
    auto.dispatch('click');
    expect(onQualityChoice.mock.calls).toEqual([['low'], ['auto']]);
    expect(quality.setTier).not.toHaveBeenCalled();
  });

  it('without the hook a tier button sets the tier, Auto does nothing, and the pressed state follows quality changes', () => {
    const quality = { tier: 'medium', setTier: vi.fn(), onChange: new Signal('q') };
    const menu = new PauseMenu({ container: document.body, input, quality, ledger: { count: 0 } });
    const [auto, low, medium] = menu.el.querySelectorAll('[data-quality]');
    auto.dispatch('click');
    expect(quality.setTier).not.toHaveBeenCalled();
    low.dispatch('click');
    expect(quality.setTier).toHaveBeenCalledWith('low');
    // With no controller to hand the choice to, the current tier is effectively pinned.
    expect(auto.getAttribute('aria-pressed')).toBe('false');
    expect(medium.getAttribute('aria-pressed')).toBe('true');
    quality.tier = 'low';
    quality.onChange.emit({ tier: 'low' });
    expect(low.getAttribute('aria-pressed')).toBe('true');
    expect(medium.getAttribute('aria-pressed')).toBe('false');
  });

  it('presses Auto while the controller chooses, and the pinned tier once one is chosen, and says which', () => {
    const quality = { tier: 'medium', setTier: vi.fn(), onChange: new Signal('q') };
    const adaptiveQuality = { pinned: null, scale: 0.8 };
    const menu = new PauseMenu({
      container: document.body, input, quality, ledger: { count: 0 }, adaptiveQuality,
    });
    const [auto, , , high] = menu.el.querySelectorAll('[data-quality]');
    const note = menu.el.querySelector('.pause-quality-note');
    expect(auto.getAttribute('aria-pressed')).toBe('true');
    expect(note.textContent).toBe('Auto is using: Medium, at 80% resolution');

    adaptiveQuality.pinned = 'high';
    quality.tier = 'high';
    quality.onChange.emit({ tier: 'high' });
    expect(auto.getAttribute('aria-pressed')).toBe('false');
    expect(high.getAttribute('aria-pressed')).toBe('true');
    expect(note.textContent).toBe('Fixed at High. Auto adjusts quality to keep movement smooth.');
  });
});

describe('PauseMenu traps Tab', () => {
  let saved;
  let menu;
  let items;

  beforeEach(() => {
    saved = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', {
      value: fakeDocument(), configurable: true, writable: true,
    });
    menu = new PauseMenu({
      container: document.body,
      input: { setFocus: vi.fn(), requestPointerLock: vi.fn() },
      quality: { tier: 'medium', setTier: vi.fn() },
      ledger: { count: 0 },
    });
    items = ['first', 'middle', 'last'].map(() => menu.panel.appendChild(new FakeElement(document, 'button')));
    menu.panel.querySelectorAll = () => items;
  });

  afterEach(() => {
    if (saved) Object.defineProperty(globalThis, 'document', saved);
    else delete globalThis.document;
  });

  const tab = (shiftKey = false) => {
    const e = { key: 'Tab', shiftKey, preventDefault: vi.fn() };
    menu.panel.dispatch('keydown', e);
    return e;
  };

  it('wraps from the last control to the first', () => {
    items[2].focus();
    const e = tab();
    expect(e.preventDefault).toHaveBeenCalled();
    expect(document.activeElement).toBe(items[0]);
  });

  it('wraps from the first control to the last on Shift+Tab', () => {
    items[0].focus();
    const e = tab(true);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(document.activeElement).toBe(items[2]);
  });

  it('leaves Tab between two controls to the browser', () => {
    items[1].focus();
    const e = tab();
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(items[1]);
  });

  it('pulls focus that is outside the panel back into it, at the end Tab is heading for', () => {
    const outside = document.body.appendChild(new FakeElement(document, 'button'));
    outside.focus();
    tab();
    expect(document.activeElement).toBe(items[0]);
    outside.focus();
    tab(true);
    expect(document.activeElement).toBe(items[2]);
  });

  it('skips a disabled control', () => {
    items[2].disabled = true;
    items[1].focus();
    const e = tab();
    expect(e.preventDefault).toHaveBeenCalled();
    expect(document.activeElement).toBe(items[0]);
  });

  it('ignores every other key', () => {
    items[2].focus();
    const e = { key: 'a', preventDefault: vi.fn() };
    menu.panel.dispatch('keydown', e);
    expect(e.preventDefault).not.toHaveBeenCalled();
  });
});
