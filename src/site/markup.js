import { BRIEFINGS } from '../exhibits/briefings.js';
import { CORE, TIMELINE } from '../exhibits/archive/story.js';
import { WING_IDENTITIES, WING_ORDER } from '../world/wingIdentities.js';
import { EXHIBITS } from './catalogue.js';
import plan from './plan.json' with { type: 'json' };

/**
 * The parts of the front page that come from the museum's own text, written into
 * index.html at build time (vite.config.js) so the page reads without JavaScript.
 */
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

const card = ({ id, title }) => `<li><a class="work" href="exhibit.html?${id}">
<img src="./site/exhibits/${id}.webp" alt="" width="800" height="600" loading="lazy" decoding="async" />
<strong>${esc(title)}</strong><span>${esc(BRIEFINGS[id].seeing)}</span></a></li>`;

const ROOMS = [
  { question: 'Where does everyone start?', wing: 'atrium' },
  ...WING_ORDER.map((wing) => ({ question: WING_IDENTITIES[wing].question, wing })),
];

const rooms = () => ROOMS.map(({ question, wing }) => `<section class="room"><h3>${esc(question)}</h3>
<ul>${EXHIBITS.filter((e) => e.wing === wing).map(card).join('')}</ul></section>`).join('\n');

/** Links on the picture of the building. The list further down holds the same ones for keyboards and screen readers. */
const pins = () => EXHIBITS.map(({ id, title }) => `<a class="pin" href="exhibit.html?${id}" tabindex="-1" style="left:${plan[id][0]}%;top:${plan[id][1]}%"><span>${esc(title)}</span></a>`).join('');

const why = () => CORE.find((c) => c.id === 'why').body.split('\n\n').map((p) => `<p>${esc(p)}</p>`).join('');

const timeline = () => TIMELINE.map(({ when, title }) => `<li><span>${esc(when.replace(' — ', ' to '))}</span>${esc(title)}</li>`).join('');

const PARTS = { rooms, pins, why, timeline };

export const fill = (html) => html.replace(/<!--site:(\w+)-->/g, (_, part) => PARTS[part]());
