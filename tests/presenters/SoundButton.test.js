import { describe, it, expect, vi } from 'vitest';
import { SoundButton } from '../../src/ui/SoundButton.js';
import { Signal } from '../../src/core/Signals.js';
import { AudioSettings } from '../../src/audio/AudioSettings.js';
import { PALETTE } from '../../src/world/build/Materials.js';

/** Just enough DOM for one button, a live region and a style tag. */
function fakeDoc() {
  const make = (tag) => {
    const handlers = new Map();
    const attrs = new Map();
    return {
      tagName: tag.toUpperCase(),
      children: [],
      textContent: '',
      innerHTML: '',
      title: '',
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      appendChild(child) { this.children.push(child); child.parent = this; return child; },
      addEventListener: (type, fn) => { handlers.set(type, fn); },
      removeEventListener: (type) => handlers.delete(type),
      dispatch: (type, event = {}) => handlers.get(type)?.(event),
      blur: vi.fn(),
      remove: vi.fn(),
    };
  };
  const doc = { createElement: make, head: make('head'), body: make('body') };
  return doc;
}

function fakeAudio({ supported = true, muted = false } = {}) {
  const settings = new AudioSettings({ storage: null });
  if (muted) settings.setMuted(true);
  const audio = {
    supported,
    settings,
    onChange: new Signal('test:audio'),
    toggleMute: vi.fn(() => settings.setMuted(!settings.muted)),
  };
  settings.onChange.on(() => audio.onChange.emit({ muted: settings.muted }));
  return audio;
}

describe('SoundButton', () => {
  it('renders nothing where sound cannot play', () => {
    const doc = fakeDoc();
    const button = new SoundButton({ container: doc.body, audio: fakeAudio({ supported: false }), doc });
    expect(button.el).toBeNull();
    expect(doc.body.children).toHaveLength(0);
    expect(doc.head.children).toHaveLength(0);
  });

  it('is a toggle button: fixed label, state in aria-pressed, icon hidden from assistive tech', () => {
    const doc = fakeDoc();
    const { el } = new SoundButton({ container: doc.body, audio: fakeAudio(), doc });
    expect(el.id).toBe('sound-toggle');
    expect(el.type).toBe('button');
    expect(el.getAttribute('aria-label')).toBe('Mute sound');
    expect(el.getAttribute('aria-pressed')).toBe('false');
    expect(el.title).toBe('Sound is on (M)');
    expect(el.innerHTML).toMatch(/<svg[^>]*aria-hidden="true"[^>]*focusable="false"/);
    expect(doc.body.children[0]).toBe(el);
  });

  it('starts pressed for a visitor who muted on an earlier visit', () => {
    const doc = fakeDoc();
    const { el } = new SoundButton({ container: doc.body, audio: fakeAudio({ muted: true }), doc });
    expect(el.getAttribute('aria-pressed')).toBe('true');
    expect(el.title).toBe('Sound is off (M)');
  });

  it('a click toggles mute, and gives focus back so Space jumps again, by pointer or by key', () => {
    const doc = fakeDoc();
    const audio = fakeAudio();
    const { el } = new SoundButton({ container: doc.body, audio, doc });
    el.dispatch('click', { detail: 1 });
    expect(audio.toggleMute).toHaveBeenCalledTimes(1);
    expect(el.blur).toHaveBeenCalledTimes(1);
    // Enter or Space on the focused button: it used to keep focus, and with it the jump key.
    el.dispatch('click', { detail: 0 });
    expect(audio.toggleMute).toHaveBeenCalledTimes(2);
    expect(el.blur).toHaveBeenCalledTimes(2);
  });

  it('follows the mute state however it changed, and announces changes but not the first render', () => {
    const doc = fakeDoc();
    const audio = fakeAudio();
    const button = new SoundButton({ container: doc.body, audio, doc });
    expect(button.status.getAttribute('aria-live')).toBe('polite');
    expect(button.status.textContent).toBe('');
    expect(button.status.parent).toBe(doc.body); // outside the button, so its name stays fixed

    audio.settings.setMuted(true); // M, or the pause menu
    expect(button.el.getAttribute('aria-pressed')).toBe('true');
    expect(button.status.textContent).toBe('Sound off');
    audio.settings.setMuted(false);
    expect(button.el.getAttribute('aria-pressed')).toBe('false');
    expect(button.status.textContent).toBe('Sound on');
  });

  it('sits top right, above the canvas and under the menu, with amber only on hover and focus', () => {
    const doc = fakeDoc();
    new SoundButton({ container: doc.body, audio: fakeAudio(), doc });
    const css = doc.head.children[0].textContent;
    expect(css).toMatch(/position: fixed; top: 14px; right: 14px; z-index: 8;/);
    expect(css).toMatch(/width: 34px; height: 34px;/);
    const amber = `#${PALETTE.amber.toString(16).padStart(6, '0')}`;
    expect(css).toMatch(new RegExp(`#sound-toggle:hover \\{[^}]*${amber}`));
    expect(css).toMatch(new RegExp(`#sound-toggle:focus-visible \\{[^}]*outline: 3px solid ${amber}`));
    // The resting rule carries no amber: it is not lit until it is being acted on.
    const resting = css.match(/#sound-toggle \{[^}]*\}/)[0];
    expect(resting).not.toMatch(new RegExp(amber));
  });

  it('stops following the settings once disposed', () => {
    const doc = fakeDoc();
    const audio = fakeAudio();
    const button = new SoundButton({ container: doc.body, audio, doc });
    const { el } = button;
    button.dispose();
    expect(el.remove).toHaveBeenCalled();
    expect(audio.onChange.count).toBe(0);
  });
});
