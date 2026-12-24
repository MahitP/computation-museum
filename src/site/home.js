import { mountWhenSeen } from './play/index.js';

for (const node of document.querySelectorAll('[data-play]')) mountWhenSeen(node, node.dataset.play);
