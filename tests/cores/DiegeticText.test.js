import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { FONT, TYPE_SCALE, minReadableSize } from '../../src/ui3d/DiegeticText.js';

describe('FONT', () => {
  // Replaces "points every font at a local absolute path", which asserted
  // `startsWith('/')` and so pinned the deploy bug in place: a root-absolute path
  // is exactly what 404s under the GitHub Pages sub-path. What has to hold is that
  // the font is local and real, not that it is spelled from the origin root.
  it('never points a font at a remote or protocol-relative origin', () => {
    for (const url of Object.values(FONT)) {
      expect(url).not.toMatch(/^(https?:)?\/\//);
    }
  });

  it('names a font file that actually ships in public/fonts', () => {
    for (const url of Object.values(FONT)) {
      const m = url.match(/fonts\/([\w-]+\.ttf)$/);
      expect(m, url).not.toBeNull();
      expect(existsSync(join('public', 'fonts', m[1])), m[1]).toBe(true);
    }
  });

  it('routes the font paths through assetUrl rather than spelling them from the origin root', () => {
    // Under the test runner BASE_URL is '/', so FONT's *values* look the same either
    // way; only the source shows whether the deployed base will be honoured. The
    // repo-wide version of this scan is below ('architectural guard: asset paths').
    const source = readFileSync(join('src', 'ui3d', 'DiegeticText.js'), 'utf8');
    expect(source).not.toMatch(/['"`]\/fonts\//);
    expect(source).toMatch(/assetUrl\(\s*['"`]fonts\//);
  });

  it('provides both a sans and a mono face', () => {
    expect(FONT.sans).toMatch(/\.ttf$/);
    expect(FONT.mono).toMatch(/\.ttf$/);
  });
});

describe('TYPE_SCALE', () => {
  it('increases monotonically', () => {
    const sizes = [
      TYPE_SCALE.caption, TYPE_SCALE.body, TYPE_SCALE.label,
      TYPE_SCALE.heading, TYPE_SCALE.display,
    ];
    for (let i = 1; i < sizes.length; i += 1) {
      expect(sizes[i]).toBeGreaterThan(sizes[i - 1]);
    }
  });

  it('keeps even the smallest size at or above the readable floor', () => {
    expect(TYPE_SCALE.caption).toBeGreaterThanOrEqual(minReadableSize(2.2));
  });
});

describe('minReadableSize', () => {
  it('grows with viewing distance', () => {
    expect(minReadableSize(4)).toBeGreaterThan(minReadableSize(2));
  });

  it('is positive at close range', () => {
    expect(minReadableSize(0.5)).toBeGreaterThan(0);
  });
});

/** Walk src/ collecting .js files. */
function sourceFiles(dir, found = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) sourceFiles(full, found);
    else if (extname(full) === '.js') found.push(full);
  }
  return found;
}

describe('architectural guard: troika text construction', () => {
  const files = sourceFiles('src');

  it('finds source files to scan', () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it('imports troika-three-text only inside the DiegeticText factory', () => {
    const offenders = files.filter((file) => {
      if (file.endsWith(join('ui3d', 'DiegeticText.js'))) return false;
      return /from\s+['"]troika-three-text['"]/.test(readFileSync(file, 'utf8'));
    });
    expect(offenders).toEqual([]);
  });

  it('never constructs troika Text outside the factory', () => {
    const offenders = files.filter((file) => {
      if (file.endsWith(join('ui3d', 'DiegeticText.js'))) return false;
      return /new\s+Text\s*\(/.test(readFileSync(file, 'utf8'));
    });
    expect(offenders).toEqual([]);
  });

  it('always assigns an explicit font in the factory, defeating the CDN resolver', () => {
    const source = readFileSync(join('src', 'ui3d', 'DiegeticText.js'), 'utf8');
    expect(source).toMatch(/\.font\s*=/);
  });

  it('disables frustum culling in the factory, so a stale worker-built bounding sphere can never cull live text', () => {
    // Regression guard: text whose content changed after creation (the
    // source reveal, the CRT readout) rendered correctly head-on but
    // vanished completely — with correct .text and synced geometry, no
    // error — the moment the dock camera was recomposed to a different
    // height. troika lays text out in a worker, so the bounding sphere
    // three.js culls against can lag or default-out; disabling culling for
    // these small instances is cheap and removes the whole failure class.
    const source = readFileSync(join('src', 'ui3d', 'DiegeticText.js'), 'utf8');
    expect(source).toMatch(/\.frustumCulled\s*=\s*false/);
  });

  it('installs the culler-owned legibility channel on every text, before its first sync', () => {
    // createText cannot run in Node (troika's sync needs its worker), so the order is
    // checked in the source: the channel is installed on every instance, and before
    // sync() so nothing can observe a text without one.
    const source = readFileSync(join('src', 'ui3d', 'DiegeticText.js'), 'utf8');
    const body = source.slice(source.indexOf('export function createText'));
    const install = body.indexOf('installLegibilityChannel(instance)');
    const sync = body.indexOf('instance.sync()');
    expect(install).toBeGreaterThan(-1);
    expect(sync).toBeGreaterThan(install);
    expect(body.indexOf('LIVE_TEXTS.add(instance)')).toBeGreaterThan(install);
  });

  it('contains no remote URLs anywhere in src', () => {
    const offenders = [];
    for (const file of files) {
      const matches = readFileSync(file, 'utf8').match(/https?:\/\/[^\s'"`)]+/g) ?? [];
      // Attribution links in comments are permitted; executable URLs are not.
      // github.com/linkedin.com cover the pause menu's "Elsewhere" links —
      // human-facing external profiles opened via <a>, not runtime asset
      // fetches, which is what this guard actually exists to catch.
      const live = matches.filter((m) => !/creativecommons|patreon|github\.com|linkedin\.com|scripts\.sil|www\.w3\.org\/2000\/svg/.test(m));
      if (live.length > 0) offenders.push([file, live]);
    }
    expect(offenders).toEqual([]);
  });
});

/**
 * Source with its comments taken out, so a comment that quotes an old spelling
 * (assetUrl.js explains itself with `'/fonts/Inter-Regular.ttf'`) is not read as
 * code. Block comments go whole; a line comment goes from a `//` that starts the
 * line or follows whitespace, which leaves `https://` inside a string alone. A
 * string that itself holds ' //' would be cut short there and could only hide a
 * path after it on that line, never invent one.
 */
function withoutComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
}

/** A root-absolute path into public/'s asset folders, in any of JS's three quotes. */
const ROOT_ABSOLUTE_ASSET = /['"`]\/(fonts|models|audio)\//;

describe('architectural guard: asset paths', () => {
  it('spells no public/ asset from the origin root anywhere in src', () => {
    // A root-absolute '/fonts/...', '/models/...' or '/audio/...' works on
    // localhost and 404s on the GitHub Pages sub-path, where it asks another
    // site's namespace for the file. Every such path goes through assetUrl
    // (src/core/assetUrl.js), which prefixes the deployed base. The fonts were
    // first; Character.js's MODEL_URL was the last one left.
    const offenders = [];
    for (const file of sourceFiles('src')) {
      const lines = withoutComments(readFileSync(file, 'utf8')).split('\n');
      lines.forEach((line, i) => {
        if (ROOT_ABSOLUTE_ASSET.test(line)) offenders.push(`${file}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('catches the spellings it is for, and not a comment or a base-relative path', () => {
    for (const bad of ["const u = '/models/visitor.glb';", 'load("/fonts/Inter-Regular.ttf")', 'x = `/audio/morning-hall.ogg`']) {
      expect(ROOT_ABSOLUTE_ASSET.test(withoutComments(bad)), bad).toBe(true);
    }
    for (const fine of [
      "assetUrl('models/visitor.glb')",
      "/**\n * (`'/fonts/Inter-Regular.ttf'`), from a doc comment\n */",
      "/* '/audio/x.ogg' */ const y = 1;",
      "const z = 2; // was '/models/x.glb'",
    ]) {
      expect(ROOT_ABSOLUTE_ASSET.test(withoutComments(fine)), fine).toBe(false);
    }
  });
});
