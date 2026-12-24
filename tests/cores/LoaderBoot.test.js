import {
  describe, it, expect, vi, afterEach,
} from 'vitest';
import {
  LOAD_STAGES, stageProgress, BootError, BOOT_ERROR_KINDS, BOOT_ERROR_MESSAGES,
  BOOT_ERROR_DETAIL_MAX, classifyBootError, bootErrorDetail, hasWebGL2, LOADER_COLORS, Loader,
} from '../../src/ui/Loader.js';
import { PALETTE } from '../../src/world/build/Materials.js';

/** WCAG 2.1 relative luminance and contrast ratio, for '#rrggbb' strings. */
const luminance = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  const ch = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('LOAD_STAGES', () => {
  it('runs in boot order and shares out the whole bar', () => {
    expect(LOAD_STAGES.map(([name]) => name)).toEqual(['engine', 'physics', 'assets', 'wings', 'warmup']);
    for (const [name, weight] of LOAD_STAGES) expect(weight, name).toBeGreaterThan(0);
    expect(LOAD_STAGES.reduce((sum, [, w]) => sum + w, 0)).toBeCloseTo(1, 12);
  });

  it('cannot be reweighted at runtime', () => {
    expect(() => { LOAD_STAGES[0][1] = 0.9; }).toThrow();
    expect(() => { LOAD_STAGES.push(['extra', 0.1]); }).toThrow();
  });
});

describe('stageProgress', () => {
  it('starts at 0 and ends at exactly 1', () => {
    expect(stageProgress('engine', 0)).toBe(0);
    // Exactly, not approximately: the last tick is what fills the bar.
    expect(stageProgress('warmup', 1)).toBe(1);
  });

  it('never goes backwards across the stages in boot order', () => {
    let previous = -Infinity;
    for (const [name] of LOAD_STAGES) {
      for (let i = 0; i <= 10; i += 1) {
        const p = stageProgress(name, i / 10);
        expect(p, `${name} ${i / 10}`).toBeGreaterThanOrEqual(previous);
        previous = p;
      }
    }
  });

  it('counts every earlier stage as done', () => {
    expect(stageProgress('assets', 0)).toBeCloseTo(0.15, 12);
    expect(stageProgress('wings', 0.5)).toBeCloseTo(0.45 + 0.225, 12);
  });

  it('clamps a fraction outside [0, 1] and treats a non-number as 0', () => {
    expect(stageProgress('assets', 7)).toBe(stageProgress('assets', 1));
    expect(stageProgress('assets', -1)).toBe(stageProgress('assets', 0));
    expect(stageProgress('assets', NaN)).toBe(stageProgress('assets', 0));
    expect(stageProgress('assets', undefined)).toBe(stageProgress('assets', 0));
  });

  it('returns null for a stage that does not exist', () => {
    expect(stageProgress('shaders', 0.5)).toBe(null);
    expect(stageProgress(undefined, 1)).toBe(null);
  });
});

describe('classifyBootError', () => {
  it('trusts a BootError that already knows its kind', () => {
    expect(classifyBootError(new BootError('webgl', 'WebGL 2 is not available'))).toBe('webgl');
    expect(classifyBootError(new BootError('asset', 'something'))).toBe('asset');
    expect(classifyBootError(new BootError('unknown', 'Failed to fetch'))).toBe('unknown');
  });

  it('reads a kind it does not recognise from the message instead', () => {
    expect(classifyBootError({ kind: 'cosmic-ray', message: 'Error creating WebGL context.' })).toBe('webgl');
  });

  it('names a renderer that cannot start as WebGL', () => {
    // three r185's own wording when hardware acceleration is off.
    expect(classifyBootError(new Error('THREE.WebGLRenderer: Error creating WebGL context.'))).toBe('webgl');
    expect(classifyBootError(new Error('Error creating WebGL context.'))).toBe('webgl');
  });

  it('names a fetch that failed as a missing file, in every engine\'s wording', () => {
    const messages = [
      'Assets.loadFont: x returned 404', // our own font check
      'Assets.loadFont: ./fonts/Inter-Regular.ttf returned 404',
      'fetch for "http://localhost/models/RobotExpressive.glb" responded with 404: Not Found', // three FileLoader
      'Failed to fetch', // Chrome
      'NetworkError when attempting to fetch resource.', // Firefox
      'Load failed', // Safari
      'Failed to fetch dynamically imported module: http://localhost/assets/Bootstrap.js', // Chrome chunk
      'error loading dynamically imported module: http://localhost/assets/Bootstrap.js', // Firefox chunk
      'Importing a module script failed.', // Safari chunk
    ];
    for (const m of messages) expect(classifyBootError(new TypeError(m)), m).toBe('asset');
  });

  it('calls anything else unknown, whatever was thrown', () => {
    for (const thrown of [new Error('boom'), new RangeError('Invalid array length'), 'a string', 42, null, undefined, {}]) {
      expect(classifyBootError(thrown), String(thrown)).toBe('unknown');
    }
  });

  it('always lands on a kind the card has words for', () => {
    for (const kind of BOOT_ERROR_KINDS) expect(typeof BOOT_ERROR_MESSAGES[kind]).toBe('string');
    expect(BOOT_ERROR_MESSAGES.asset).toContain("didn't arrive");
  });
});

describe('BootError', () => {
  it('is an Error that carries its kind and its cause', () => {
    const cause = new Error('underlying');
    const e = new BootError('asset', 'font missing', { cause });
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe('BootError');
    expect(e.kind).toBe('asset');
    expect(e.message).toBe('font missing');
    expect(e.cause).toBe(cause);
  });
});

describe('bootErrorDetail', () => {
  it('shows a short message as it is', () => {
    expect(bootErrorDetail(new Error('Assets.loadFont: x returned 404'))).toBe('Assets.loadFont: x returned 404');
    expect(bootErrorDetail('thrown string')).toBe('thrown string');
    expect(bootErrorDetail(undefined)).toBe('');
  });

  it('caps a long one, so a stack-sized message cannot fill the card', () => {
    const detail = bootErrorDetail(new Error('x'.repeat(5000)));
    expect(detail).toHaveLength(BOOT_ERROR_DETAIL_MAX);
    expect(BOOT_ERROR_DETAIL_MAX).toBe(200);
    expect(detail.endsWith('…')).toBe(true);
  });
});

describe('hasWebGL2', () => {
  const docWith = (getContext) => ({ createElement: () => ({ getContext }) });

  it('is true when a WebGL 2 context can be made, and releases it at once', () => {
    const loseContext = vi.fn();
    const getContext = vi.fn(() => ({ getExtension: (n) => (n === 'WEBGL_lose_context' ? { loseContext } : null) }));
    expect(hasWebGL2(docWith(getContext))).toBe(true);
    expect(getContext).toHaveBeenCalledWith('webgl2');
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it('is still true when the context cannot be released early', () => {
    expect(hasWebGL2(docWith(() => ({ getExtension: () => null })))).toBe(true);
  });

  it('is false when the browser returns no context', () => {
    expect(hasWebGL2(docWith(() => null))).toBe(false);
  });

  it('is false, not a throw, when asking fails', () => {
    expect(hasWebGL2(docWith(() => { throw new Error('blocked'); }))).toBe(false);
    expect(hasWebGL2({ createElement: () => { throw new Error('no DOM'); } })).toBe(false);
    expect(hasWebGL2(undefined)).toBe(false);
  });
});

describe('loader colours', () => {
  it('keeps its text above WCAG AA, on the ground and on the button', () => {
    expect(contrast(LOADER_COLORS.text, LOADER_COLORS.amber)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(LOADER_COLORS.button, LOADER_COLORS.text)).toBeGreaterThanOrEqual(4.5);
  });

  it('uses the palette\'s amber, written out so the loader need not import three.js', () => {
    expect(LOADER_COLORS.amber.toLowerCase())
      .toBe(`#${PALETTE.amber.toString(16).padStart(6, '0')}`.toLowerCase());
  });
});

/**
 * Just enough DOM for Loader. Elements keep real children, so the error card can be
 * walked and checked node by node; `querySelector` on the static progress markup,
 * which arrives as an innerHTML string the fake does not parse, hands back one
 * stand-in element per selector. `isConnected` follows the parent chain to the
 * container, the one node that counts as being in the document.
 */
class FakeElement {
  constructor(doc, tag) {
    this.doc = doc;
    this.tagName = tag.toUpperCase();
    this.parent = null;
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.textContent = '';
    this.innerHTML = '';
    this.className = '';
    this._attrs = new Map();
    this._handlers = new Map();
    this._stand_ins = new Map();
    this._inDocument = false;
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    };
  }

  get isConnected() {
    for (let n = this; n; n = n.parent) if (n._inDocument) return true;
    return false;
  }

  appendChild(child) {
    child.remove?.();
    child.parent = this;
    this.children.push(child);
    return child;
  }

  replaceChildren(...nodes) {
    for (const c of this.children) c.parent = null;
    this.children = [];
    for (const n of nodes) this.appendChild(n);
  }

  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }

  querySelector(selector) {
    if (!this._stand_ins.has(selector)) this._stand_ins.set(selector, new FakeElement(this.doc, 'div'));
    return this._stand_ins.get(selector);
  }

  addEventListener(type, fn) {
    if (!this._handlers.has(type)) this._handlers.set(type, []);
    this._handlers.get(type).push(fn);
  }

  dispatch(type) { for (const fn of this._handlers.get(type) ?? []) fn({ target: this }); }

  setAttribute(k, v) { this._attrs.set(k, String(v)); }

  getAttribute(k) { return this._attrs.get(k) ?? null; }

  focus(options) { this.doc.activeElement = this; this.doc.focusOptions = options; }
}

function fakeDocument() {
  const doc = { activeElement: null };
  doc.createElement = (tag) => new FakeElement(doc, tag);
  doc.createTextNode = (text) => ({ textContent: text, remove() {} });
  doc.head = new FakeElement(doc, 'head');
  return doc;
}

function makeLoader() {
  const doc = fakeDocument();
  const container = new FakeElement(doc, 'div');
  container._inDocument = true;
  const reload = vi.fn();
  const loader = new Loader(container, { doc, reload });
  return { doc, container, reload, loader };
}

/** Every element under `root`, depth first. */
function* descendants(root) {
  for (const c of root.children ?? []) {
    yield c;
    yield* descendants(c);
  }
}
const byClass = (root, cls) => [...descendants(root)].find((n) => n.className === cls) ?? null;
const textOf = (node) => [node.textContent, ...(node.children ?? []).map(textOf)].join('');

describe('Loader', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('is a labelled progress bar whose value follows the progress', () => {
    const { loader } = makeLoader();
    expect(loader.el.innerHTML).toContain('role="progressbar"');
    expect(loader.el.innerHTML).toContain('aria-label="Opening the museum"');
    expect(loader.el.innerHTML).toContain('aria-valuemin="0"');
    expect(loader.el.innerHTML).toContain('aria-valuemax="100"');
    loader.setProgress(0.42);
    expect(loader._track.getAttribute('aria-valuenow')).toBe('42');
    expect(loader._pct.textContent).toBe('42%');
    expect(loader._bar.style.width).toBe('42%');
  });

  it('only moves forward through the stages', () => {
    const { loader } = makeLoader();
    loader.stage('assets', 1);
    expect(loader._track.getAttribute('aria-valuenow')).toBe('45');
    loader.stage('assets', 0.5); // a late tick
    loader.stage('engine', 1); // a stage reported out of order
    loader.stage('nonsense', 1);
    expect(loader._track.getAttribute('aria-valuenow')).toBe('45');
    loader.stage('wings', 0.5);
    expect(loader._track.getAttribute('aria-valuenow')).toBe('68');
    loader.stage('warmup', 1);
    expect(loader._track.getAttribute('aria-valuenow')).toBe('100');
  });

  it('replaces the bar with an error card that says what failed and how to recover', () => {
    const { doc, loader, reload } = makeLoader();
    const err = new Error('Assets.loadFont: ./fonts/Inter-Regular.ttf returned 404');
    expect(loader.fail(err)).toBe('asset');

    expect(loader.el.getAttribute('role')).toBe('alert');
    expect(loader.el.classList.contains('hidden')).toBe(false);
    expect(loader.el.children).toHaveLength(1);
    const card = loader.el.children[0];
    expect(card.className).toBe('loader-fail');
    expect(card.dataset.kind).toBe('asset');
    expect(textOf(card)).toContain("The museum couldn't open");
    expect(byClass(card, 'loader-fail-msg').textContent).toBe(BOOT_ERROR_MESSAGES.asset);
    expect(byClass(card, 'loader-detail').textContent).toBe(err.message);

    const button = byClass(card, 'loader-reload');
    expect(button.tagName).toBe('BUTTON');
    expect(button.type).toBe('button');
    expect(button.textContent).toBe('Reload');
    expect(doc.activeElement).toBe(button);
    expect(doc.focusOptions).toEqual({ preventScroll: true });
    button.dispatch('click');
    expect(reload).toHaveBeenCalledTimes(1);

    const link = [...descendants(card)].find((n) => n.tagName === 'A');
    expect(link.href).toBe('https://github.com/MahitP');
    expect(link.target).toBe('_blank');
    expect(link.rel).toBe('noopener noreferrer');
  });

  it('words each kind of failure differently', () => {
    for (const [err, kind] of [
      [new BootError('webgl', 'WebGL 2 is not available'), 'webgl'],
      [new Error('fetch for "x.glb" responded with 404: Not Found'), 'asset'],
      [new Error('boom'), 'unknown'],
    ]) {
      const { loader } = makeLoader();
      expect(loader.fail(err)).toBe(kind);
      expect(byClass(loader.el, 'loader-fail-msg').textContent).toBe(BOOT_ERROR_MESSAGES[kind]);
    }
  });

  it('never parses the error text as markup', () => {
    const { loader } = makeLoader();
    const hostile = '<img src=x onerror="alert(1)"> returned 404';
    loader.fail(new Error(hostile));
    expect(byClass(loader.el, 'loader-detail').textContent).toBe(hostile);
    for (const n of descendants(loader.el)) expect(n.innerHTML ?? '').toBe('');
  });

  it('caps the detail at 200 characters', () => {
    const { loader } = makeLoader();
    loader.fail(new Error('y'.repeat(1000)));
    expect(byClass(loader.el, 'loader-detail').textContent.length).toBeLessThanOrEqual(200);
  });

  it('still shows the card when boot fails after the loader began to fade out', () => {
    vi.useFakeTimers();
    const { loader, container } = makeLoader();
    loader.hide();
    vi.advanceTimersByTime(800);
    expect(loader.el.isConnected).toBe(false);

    loader.fail(new Error('boom'));
    expect(loader.el.isConnected).toBe(true);
    expect(container.children).toContain(loader.el);
    expect(loader.el.classList.contains('hidden')).toBe(false);
  });

  it('is not faded out once it has failed', () => {
    vi.useFakeTimers();
    const { loader } = makeLoader();
    loader.fail(new Error('boom'));
    loader.hide();
    vi.advanceTimersByTime(800);
    expect(loader.el.classList.contains('hidden')).toBe(false);
    expect(loader.el.isConnected).toBe(true);
  });
});
