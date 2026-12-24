import * as THREE from 'three';
import { DEFAULT_BUCKET_COUNT, DEFAULT_HASH_CONFIG, generateDictionary } from '../../exhibits/spellChecker/core/Dictionary.js';
import { HashTable } from '../../exhibits/spellChecker/core/HashTable.js';
import { RollingHash } from '../../exhibits/spellChecker/core/RollingHash.js';
import { createText, disposeText } from '../../ui3d/DiegeticText.js';
import { roundedBox, releaseGeometry } from '../build/Kit.js';
import { PALETTE } from '../build/Materials.js';

const COLUMNS = 27;
const PITCH = 0.5;
const FACE = 0.455;
const DEPTH = 0.7;
/** How far a drawer stands out: a little, plus more for each word already in it. */
const REST = 0.05;
const PER_WORD = 0.07;
const PULL = 0.42;
const WORD_SECONDS = 2.1;

const EMPTY = new THREE.Color(0x24272b);
const FULL = new THREE.Color(0xb9e0ea);
const LIT = new THREE.Color(PALETTE.amber);

/** The hash table the Spell Checker exhibit starts with, words and all. */
export function filledTable() {
  const hash = new RollingHash(DEFAULT_HASH_CONFIG);
  const table = new HashTable({ buckets: DEFAULT_BUCKET_COUNT, hashFn: (word) => hash.hash(word) });
  const words = generateDictionary();
  for (const word of words) table.insert(word);
  return { table, words };
}

/**
 * The Spell Checker's 157 buckets as drawers in the wall, each standing out by how many
 * words it holds. A word comes up, is hashed by the real function, and its drawer opens.
 */
export class BucketWall {
  /** Hung on a wall facing -x at `position` (the block's centre), words under its left end. */
  constructor({ position, motion }) {
    this.motion = motion;
    const { table, words } = filledTable();
    this.words = words;
    this._table = table;
    this._sizes = table.bucketSizes;
    this._most = Math.max(...this._sizes);
    this._at = 0;
    this._timer = WORD_SECONDS;
    this._open = -1;

    this.group = new THREE.Group();
    this.group.name = 'bucketWall';
    this.group.position.set(position.x, position.y, position.z);
    this.group.rotation.y = -Math.PI / 2;
    this.geometry = roundedBox(FACE, FACE, DEPTH, 0.008);
    this.material = new THREE.MeshStandardMaterial({ roughness: 0.55 });
    this.drawers = new THREE.InstancedMesh(this.geometry, this.material, this._sizes.length);
    this.drawers.name = 'bucketDrawers';
    this.drawers.receiveShadow = true;
    this.group.add(this.drawers);

    this.rows = Math.ceil(this._sizes.length / COLUMNS);
    this._out = Float32Array.from(this._sizes, (n) => REST + n * PER_WORD);
    this._glow = new Float32Array(this._sizes.length);
    this._matrix = new THREE.Matrix4();
    this._colour = new THREE.Color();
    this._place(0);
    this.drawers.computeBoundingSphere();

    const left = -(COLUMNS * PITCH) / 2;
    const below = -(this.rows * PITCH) / 2 - 0.16;
    const line = (size, y) => {
      const text = createText({ text: ' ', size, color: 0xf1f2ef, letterSpacing: -0.02, lineHeight: 1.1 });
      text.position.set(left, below - y, 0.02);
      this.group.add(text);
      return text;
    };
    this.word = line(0.46, 0);
    this.drawer = line(0.2, 0.56);
  }

  /** The bucket `word` belongs in. */
  bucketOf(word) { return this._table.lookup(word).bucket; }

  tick(dt) {
    this._timer += dt;
    if (this._timer >= WORD_SECONDS) {
      this._timer = 0;
      // Every seventh word, so neighbours in the list (which share letters) do not follow.
      this._at = (this._at + 7) % this.words.length;
      const word = this.words[this._at];
      this._open = this.bucketOf(word);
      this.word.text = word;
      this.drawer.text = `goes in drawer ${this._open + 1} of ${this._sizes.length}`;
      this.word.sync();
      this.drawer.sync();
    }
    this._place(1 - Math.exp(-dt * 7));
  }

  _place(ease) {
    const still = this.motion?.reduced === true;
    for (let i = 0; i < this._sizes.length; i += 1) {
      const lit = i === this._open ? 1 : 0;
      this._out[i] += (REST + this._sizes[i] * PER_WORD + (still ? 0 : lit * PULL) - this._out[i]) * ease;
      this._glow[i] += (lit - this._glow[i]) * ease;
      const x = ((i % COLUMNS) - (COLUMNS - 1) / 2) * PITCH;
      const y = ((this.rows - 1) / 2 - Math.floor(i / COLUMNS)) * PITCH;
      this._matrix.makeTranslation(x, y, this._out[i] - DEPTH / 2);
      this.drawers.setMatrixAt(i, this._matrix);
      this._colour.lerpColors(EMPTY, FULL, this._sizes[i] / this._most).lerp(LIT, this._glow[i]);
      this.drawers.setColorAt(i, this._colour);
    }
    this.drawers.instanceMatrix.needsUpdate = true;
    this.drawers.instanceColor.needsUpdate = true;
  }

  dispose() {
    disposeText(this.word);
    disposeText(this.drawer);
    this.drawers.dispose();
    this.material.dispose();
    releaseGeometry(this.geometry);
  }
}
