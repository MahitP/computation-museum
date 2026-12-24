import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { BRIEFINGS } from '../../src/exhibits/briefings.js';
import { EXHIBITS } from '../../src/site/catalogue.js';
import { fill } from '../../src/site/markup.js';
import { PLAY } from '../../src/site/play/index.js';
import { read } from '../../src/site/play/expression.js';
import { TOUR } from '../../src/ui/Guide.js';

const plan = JSON.parse(readFileSync('src/site/plan.json', 'utf8'));
const ids = EXHIBITS.map((e) => e.id);

describe('the catalogue', () => {
  it('lists every exhibit once, each with its words, its picture and its place on the plan', () => {
    expect([...ids].sort()).toEqual(Object.keys(BRIEFINGS).sort());
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(existsSync(`public/site/exhibits/${id}.webp`), id).toBe(true);
      expect(plan[id], id).toHaveLength(2);
      for (const at of plan[id]) expect(at > 0 && at < 100, id).toBe(true);
    }
  });

  it('only offers pages and tour stops for exhibits that exist', () => {
    for (const id of [...Object.keys(PLAY), ...TOUR]) expect(ids).toContain(id);
  });
});

describe('the front page', () => {
  const html = fill(readFileSync('index.html', 'utf8'));

  it('has every exhibit in the markup itself, so it reads without JavaScript', () => {
    expect(html).not.toContain('<!--site:');
    for (const id of ids) expect(html).toContain(`class="work" href="exhibit.html?${id}"`);
    for (const [, id] of html.matchAll(/data-play="([^"]+)"/g)) expect(PLAY).toHaveProperty(id);
  });

  it('names the school state and nothing nearer', () => {
    expect(html).not.toMatch(/High School\b|[A-Z]\w+, (NJ|New Jersey)/);
  });
});

describe('reading an expression', () => {
  it('gives the answer, a value for each step, and says when it cannot', () => {
    const { value, values, error } = read('12 + 7 * (3 - 1)');
    expect(value).toBe(26);
    expect([...values.values()]).toEqual(expect.arrayContaining([2, 14, 26]));
    expect(error).toBeNull();
    for (const bad of ['', '2 +', '2 $ 3', '4 / 0']) expect(read(bad).error, bad).toBeTruthy();
  });
});
