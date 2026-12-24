import { DEFAULT_BUCKET_COUNT, DEFAULT_HASH_CONFIG, generateDictionary } from '../../exhibits/spellChecker/core/Dictionary.js';
import { HashTable } from '../../exhibits/spellChecker/core/HashTable.js';
import { RollingHash } from '../../exhibits/spellChecker/core/RollingHash.js';
import { button, el, status } from './kit.js';

/** Type a word and see which bucket it goes straight to. */
export function mount(root) {
  const hash = new RollingHash(DEFAULT_HASH_CONFIG);
  const table = new HashTable({ buckets: DEFAULT_BUCKET_COUNT, hashFn: (word) => hash.hash(word) });
  for (const word of generateDictionary()) table.insert(word);

  const buckets = table.bucketSizes.map((n) => el('span', { 'data-size': Math.min(4, n) }));
  const input = el('input', {
    class: 'word-input', value: 'animal', 'aria-label': 'Word to check', maxlength: 24,
    autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
  });
  const said = status();
  const chain = el('p', { class: 'hash-chain' });
  const check = () => {
    const word = input.value.trim().toLowerCase();
    for (const b of buckets) b.removeAttribute('data-hit');
    if (!word) { said.textContent = 'Type a word first.'; chain.textContent = ''; return; }
    const { found, bucket, depth, probes } = table.lookup(word);
    buckets[bucket].setAttribute('data-hit', '');
    const looked = found ? depth + 1 : probes;
    said.textContent = `“${word}” ${found ? 'is a word it knows' : 'is not in its dictionary'}. It went straight to bucket ${bucket} and compared ${looked} ${looked === 1 ? 'word' : 'words'}, not all ${table.size}.`;
    const words = table.chainAt(bucket);
    chain.textContent = words.length ? `In bucket ${bucket}: ${words.join(', ')}` : `Bucket ${bucket} is empty.`;
  };
  root.append(
    el('div', { class: 'hash-grid', role: 'img', 'aria-label': `${table.size} words spread over ${table.buckets} buckets` }, ...buckets),
    el('div', { class: 'play-side' },
      el('form', { class: 'play-row', onsubmit: (e) => { e.preventDefault(); check(); } }, input, button('Check', null, { type: 'submit' })),
      said, chain),
  );
  check();
}
