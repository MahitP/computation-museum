import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

/**
 * The parts of the app shell that live in markup and in the shape of the import
 * graph, where no behaviour test can see them.
 */

const read = (path) => readFileSync(path, 'utf8');

/** Static `import ... from '...'` and bare `import '...'` specifiers. `import(...)` is not one. */
function staticImports(source) {
  const found = [];
  const re = /^\s*import\s+(?:[^'"()]*?\sfrom\s*)?['"]([^'"]+)['"]/gm;
  for (let m = re.exec(source); m; m = re.exec(source)) found.push(m[1]);
  return found;
}

/** Every module `entry` loads before its first line runs, following static imports only. */
function staticClosure(entry) {
  const seen = new Set();
  const bare = new Set();
  const stack = [normalize(entry)];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of staticImports(read(file))) {
      if (spec.startsWith('.')) stack.push(normalize(join(dirname(file), spec)));
      else bare.add(spec);
    }
  }
  return { files: [...seen], bare: [...bare] };
}

describe('the gate loads before the museum does', () => {
  it('imports nothing heavy statically from main.js, so a gated device downloads only the gate', () => {
    // Bootstrap, Simulation and WingLoader are dynamic imports behind the gate. If a
    // static import ever reaches three.js, Rapier or troika again, a phone that is
    // about to be turned away downloads ~3.4 MB to be told so.
    const { files, bare } = staticClosure('src/main.js');
    expect(bare).toEqual([]);
    expect(files.length).toBeLessThan(10);
    for (const f of files) {
      expect(f, f).not.toMatch(/Bootstrap|Simulation|WingLoader|Materials|DiegeticText/);
    }
  });

  it('still reaches the boot modules, dynamically', () => {
    const main = read('src/main.js');
    for (const m of ['./core/Bootstrap.js', './core/Simulation.js', './world/WingLoader.js']) {
      expect(main).toContain(`import('${m}')`);
    }
  });
});

describe('museum.html', () => {
  const html = read('museum.html');

  it('names the favicon under the deployed base, and the file exists', () => {
    const href = html.match(/<link rel="icon" href="([^"]+)"/)?.[1];
    expect(href).toBeDefined();
    expect(href.startsWith('/')).toBe(false);
    expect(href).toBe('%BASE_URL%favicon.svg');
    expect(existsSync('public/favicon.svg')).toBe(true);
  });

  it('lets the visitor zoom', () => {
    // maximum-scale blocks pinch zoom (WCAG 1.4.4), and iOS ignores it anyway.
    const viewport = html.match(/<meta name="viewport" content="([^"]+)"/)?.[1];
    expect(viewport).toBe('width=device-width, initial-scale=1, viewport-fit=cover');
  });

  it('announces the gate politely and carries both reasons', () => {
    const notice = html.match(/<div id="too-narrow"[^>]*>/)?.[0] ?? '';
    expect(notice).toContain('role="status"');
    expect(notice).toContain('aria-live="polite"');
    expect(notice).not.toContain('role="alert"');
    expect(notice).toContain('data-visible="false"');
    expect(html).toContain('<div data-for="size">');
    expect(html).toContain('<div data-for="turn">');
    expect(html).toContain('<span data-min-size>691 × 481</span>');
  });

  it('opens every external link in a new tab without handing it the opener', () => {
    const links = [...html.matchAll(/<a [^>]*href="https?:[^"]*"[^>]*>/g)].map((m) => m[0]);
    expect(links.length).toBeGreaterThan(0);
    for (const a of links) {
      expect(a, a).toContain('target="_blank"');
      expect(a, a).toContain('rel="noopener noreferrer"');
    }
  });

  it('says something without JavaScript', () => {
    expect(html).toMatch(/<noscript>[\s\S]*needs JavaScript[\s\S]*<\/noscript>/);
  });

  it('keeps the canvas from turning a pinch into a page zoom', () => {
    expect(html).toMatch(/canvas \{[^}]*touch-action: none/);
  });
});

/**
 * main.js's `run()` cannot execute in Node (it starts a renderer loop), so the sound
 * wiring is checked in its source: each of these lines is a behaviour nothing else
 * exercises outside a browser.
 */
describe('the running museum wires its sound', () => {
  const main = read('src/main.js');
  const body = (name) => {
    const at = main.indexOf(`const ${name} = (why) => {`);
    return main.slice(at, main.indexOf('};', at));
  };

  it('steps the bus once per fixed step', () => {
    expect(main).toContain('app.loop.onFixed.on(({ dt }) => app.audio.update(dt));');
  });

  it('suppresses sound whenever the loop is paused, by the same reason, and lifts it on resume', () => {
    expect(body('pause')).toContain('app.audio.setSuppressed(why, true);');
    expect(body('resume')).toContain('app.audio.setSuppressed(why, false);');
  });

  it('disposes the bus after the museum, so the Music Box lets go of it first', () => {
    const museum = main.indexOf('app.museum.dispose();');
    const audio = main.indexOf('app.audio.dispose();');
    expect(museum).toBeGreaterThan(-1);
    expect(audio).toBeGreaterThan(museum);
    expect(main.indexOf('app.engine.dispose();')).toBeGreaterThan(audio);
  });

  it('exposes the bus and the corner button for verification', () => {
    expect(main).toMatch(/audio: app\.audio, soundButton: app\.soundButton,/);
  });
});
