import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The words on every engage plate, read from source (spec C4).
 *
 * A source scan rather than building sixteen presenters, because the defect is in a
 * string literal: six plates showed the docked key on approach (`'PLAY  [WASD]'`), so
 * `[E]`, the only key that works from the floor, appeared on none of them. `prompt` is
 * the approach label and must end in `[E]`; `dockedPrompt` is the in-exhibit hint the
 * base class swaps in on engage.
 *
 * Both are drawn by troika from the local font subset, so both stay printable ASCII:
 * a glyph outside it sends troika to a CDN for a fallback font (see EngagePlate.js).
 */
const presenterFiles = () => {
  const root = 'src/exhibits';
  const files = ['src/exhibits/Exhibit.js'];
  for (const entry of readdirSync(root, { recursive: true })) {
    const path = String(entry);
    if (/(^|\/)presenter\/[^/]+\.js$/.test(path)) files.push(join(root, path));
  }
  return files.sort();
};

/** Every `get <name>() { return '<literal>'; }` in the scanned files. */
function literals(name) {
  const pattern = new RegExp(`get ${name}\\(\\)\\s*\\{\\s*return\\s+(['"\`])((?:(?!\\1).)*)\\1`, 'g');
  const found = [];
  for (const file of presenterFiles()) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(pattern)) found.push({ file, text: match[2] });
  }
  return found;
}

describe('engage prompts', () => {
  it('finds a prompt for the base class and every presenter', () => {
    // 1 base + 16 exhibits at the time of writing; fewer means the scan broke.
    expect(literals('prompt').length).toBeGreaterThanOrEqual(16);
  });

  it('ends every approach prompt in [E], the one key that works from the floor', () => {
    for (const { file, text } of literals('prompt')) {
      expect(text, `${file}: '${text}'`).toMatch(/\[E\]$/);
    }
  });

  it('keeps every prompt and docked hint to printable ASCII', () => {
    for (const { file, text } of [...literals('prompt'), ...literals('dockedPrompt')]) {
      expect(text, `${file}: '${text}'`).toMatch(/^[\x20-\x7E]+$/);
    }
  });

  it('never repeats [E] as the docked hint, which would hide the real keys', () => {
    for (const { file, text } of literals('dockedPrompt')) {
      expect(text, `${file}: '${text}'`).not.toMatch(/\[E\]$/);
    }
  });
});

describe('engage plate ownership', () => {
  /**
   * The base class adopts the plate through a `plate` accessor, which is how it hands
   * the plate the reduced-motion setting (audit-6: six presenters forgot to pass it on
   * each tick). A class field named `plate`, or a presenter's own accessor, would
   * shadow that and quietly bring the bug back.
   */
  it('lets no presenter shadow the base class plate accessor', () => {
    for (const file of presenterFiles().filter((f) => f !== 'src/exhibits/Exhibit.js')) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toMatch(/^\s*(static\s+)?plate\s*[=;]/m);
      expect(source, file).not.toMatch(/^\s*(get|set)\s+plate\s*\(/m);
    }
  });

  it('assigns every EngagePlate to this.plate, where the base class sees it', () => {
    for (const file of presenterFiles()) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/^.*new EngagePlate\(.*$/gm)) {
        expect(match[0], file).toMatch(/this\.plate\s*=\s*new EngagePlate\(/);
      }
    }
  });
});
