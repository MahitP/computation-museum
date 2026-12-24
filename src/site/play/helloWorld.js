import { HELLO_WORLD_SOURCE } from '../../exhibits/helloWorld/core/SourceDocument.js';
import { button, el } from './kit.js';

export function mount(root) {
  const out = el('output', { class: 'hello-out' });
  root.append(el('pre', { class: 'hello' }, el('code', {}, HELLO_WORLD_SOURCE)),
    el('div', { class: 'play-row' }, button('Run it', () => { out.textContent = 'Hello World'; }), out));
}
