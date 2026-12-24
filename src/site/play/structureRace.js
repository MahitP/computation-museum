import { RaceStepper } from '../../exhibits/structureRace/core/RaceStepper.js';
import { button, el, run, status } from './kit.js';

const COUNT = 32;
const ITEMS = Array.from({ length: COUNT }, (_, i) => `key-${i}`);
const LANES = [['array', 'Array'], ['list', 'Linked list'], ['table', 'Hash table']];

/** One lookup, three ways of storing the same thirty-two keys. */
export function mount(root) {
  const race = new RaceStepper({ items: ITEMS, buckets: COUNT });
  const said = status('Thirty-two keys, stored three ways. Look one up in all three at once.');
  let stop = () => {};
  const lanes = LANES.map(([key, name]) => {
    const cells = ITEMS.map(() => el('i'));
    const count = el('span', { class: 'race-count' }, '0');
    return {
      key, cells, count, node: el('div', { class: 'race-lane' }, el('span', { class: 'race-name' }, name), el('span', { class: 'race-cells', 'aria-hidden': 'true' }, ...cells), count),
    };
  });
  const start = (key, what) => {
    stop();
    race.reset();
    race.submit(key);
    const compared = { array: 0, list: 0, table: 0 };
    for (const l of lanes) { l.count.textContent = '0'; for (const c of l.cells) c.removeAttribute('data-on'); }
    said.textContent = `Looking for ${what}.`;
    stop = run(() => {
      const { done, events } = race.step();
      for (const e of events) if (e.type === 'compare' || e.type === 'probe') compared[e.lane] += 1;
      for (const l of lanes) {
        l.count.textContent = String(compared[l.key]);
        l.cells.forEach((c, i) => c.toggleAttribute('data-on', i < compared[l.key]));
      }
      if (!done) return true;
      said.textContent = `The array and the list compared ${compared.array} keys. The hash table compared ${compared.table}.`;
      return false;
    }, 14);
  };
  root.append(el('div', { class: 'race' }, ...lanes.map((l) => l.node)),
    el('div', { class: 'play-row' },
      button('Find the last key', () => start(ITEMS[COUNT - 1], 'the last key, the worst case for a list')),
      button('Find a missing key', () => start('not-present-key', 'a key that is not there'), { class: 'btn quiet' })),
    said);
}
