import { BRIEFINGS } from '../exhibits/briefings.js';
import { WING_IDENTITIES } from '../world/wingIdentities.js';
import { EXHIBITS, GITHUB, exhibitById } from './catalogue.js';
import { el } from './play/kit.js';
import { PLAY, mountWhenSeen } from './play/index.js';

/**
 * exhibit.html?<id>: one page for any exhibit.
 * shortcut: every exhibit shares one page title and description when a link to it is
 * previewed; build a file per exhibit if those links start being shared.
 */
const exhibit = exhibitById(decodeURIComponent(window.location.search.slice(1).split('&')[0]));

function page({ id, title, wing, repo }) {
  const { seeing, matters, concept, from } = BRIEFINGS[id];
  const at = EXHIBITS.findIndex((e) => e.id === id);
  const near = (step) => EXHIBITS[(at + step + EXHIBITS.length) % EXHIBITS.length];
  const link = (e, rel) => el('a', { href: `exhibit.html?${e.id}`, rel }, el('span', {}, rel === 'next' ? 'Next' : 'Previous'), e.title);
  const playable = id in PLAY;
  const stage = playable
    ? el('div', { class: 'play' })
    : el('img', { class: 'still', src: `./site/exhibits/${id}.webp`, alt: `${title} running in the museum`, width: 800, height: 600 });
  if (playable) mountWhenSeen(stage, id);

  document.title = `${title}, the Computation Museum`;
  document.querySelector('meta[name=description]').content = seeing;
  document.body.append(
    el('header', { class: 'one-top' },
      el('nav', { 'aria-label': 'Museum' }, el('a', { href: 'index.html' }, 'The Computation Museum'), el('a', { href: 'index.html#exhibits' }, 'All exhibits')),
      el('h1', {}, title), el('p', {}, seeing)),
    el('main', {},
      el('section', { class: `stage${id === 'maze-explorer' ? ' petrol' : ''}`, 'aria-label': 'The exhibit' }, stage,
        ...(playable ? [] : [el('p', {}, 'This one is about a machine running, so it lives in the building.')])),
      el('section', { class: 'told' },
        el('div', {}, el('h2', {}, 'The idea'), el('p', {}, concept)),
        el('div', {}, el('h2', {}, 'Why it matters'), el('p', {}, matters)),
        el('div', {}, el('h2', {}, 'Where it came from'), el('p', {}, from),
          ...(repo ? [el('p', {}, el('a', { href: `${GITHUB}/${repo}` }, `MahitP/${repo} on GitHub`))] : []))),
      el('p', { class: 'again' }, el('a', { href: `museum.html#${id}` }, 'See it in the museum')),
      el('p', { class: 'where' }, WING_IDENTITIES[wing] ? `It stands in the room that asks “${WING_IDENTITIES[wing].question}”` : 'It is the first thing you meet, in the atrium.')),
    el('footer', { class: 'near' }, link(near(-1), 'prev'), link(near(1), 'next')),
  );
}

if (exhibit) page(exhibit);
else window.location.replace('index.html#exhibits');
