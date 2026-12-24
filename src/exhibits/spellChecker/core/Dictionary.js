import { RollingHash } from './RollingHash.js';

/**
 * The spell-checker's dictionary: real English words.
 *
 * An earlier version generated pronounceable filler arithmetically from an
 * (onset, nucleus, coda) grammar, on the reasoning that a real word list
 * would cost payload. That reasoning was wrong twice over. The bytes are
 * negligible — this list is a couple of kilobytes beside a 464 KB character
 * model — and, more importantly, a *spell checker* stocked with non-words
 * refutes its own premise: a visitor who types "cat" and is told it is absent
 * while "snea" and "whai" sit in the table learns the exhibit is broken, not
 * how a hash table works.
 *
 * The list is a fixed literal, so it is deterministic by construction — the
 * same words in the same order on every load, with no seed to thread through
 * and no `Math.random()` (which cores may not call anyway).
 */

const WORDS = Object.freeze([
  'about', 'above', 'accept', 'across', 'action', 'actual', 'adapt', 'admit', 'adopt',
  'advice', 'affect', 'afraid', 'after', 'again', 'agree', 'ahead', 'allow', 'almost', 'alone',
  'along', 'already', 'always', 'among', 'amount', 'ancient', 'animal', 'announce', 'answer',
  'anyone', 'appear', 'apple', 'apply', 'argue', 'arrive', 'article', 'aspect', 'assume',
  'attack', 'attempt', 'attend', 'author', 'autumn', 'avoid', 'awake', 'basic', 'beauty',
  'become', 'before', 'begin', 'behind', 'believe', 'below', 'beneath', 'beside', 'better',
  'between', 'beyond', 'bicycle', 'border', 'bottle', 'bottom', 'branch', 'breathe', 'bridge',
  'bright', 'bring', 'broken', 'brother', 'budget', 'build', 'butter', 'camera', 'cancel',
  'candle', 'cannot', 'canvas', 'carbon', 'careful', 'carry', 'castle', 'catch', 'caught',
  'center', 'certain', 'chance', 'change', 'chapter', 'charge', 'cheese', 'choice', 'choose',
  'circle', 'citizen', 'clever', 'climb', 'closer', 'cloud', 'coffee', 'collect', 'colour',
  'column', 'combine', 'comfort', 'common', 'company', 'compare', 'complex', 'concept',
  'concern', 'confirm', 'connect', 'consider', 'contain', 'context', 'continue', 'control',
  'convert', 'copper', 'corner', 'correct', 'cotton', 'council', 'country', 'couple',
  'courage', 'cover', 'create', 'credit', 'crystal', 'culture', 'curious', 'current', 'custom',
  'damage', 'danger', 'decide', 'declare', 'decline', 'defend', 'define', 'degree', 'deliver',
  'demand', 'density', 'depend', 'derive', 'describe', 'desert', 'design', 'desire', 'detail',
  'detect', 'develop', 'device', 'diamond', 'differ', 'digital', 'dinner', 'direct',
  'discover', 'distance', 'divide', 'doctor', 'double', 'doubt', 'dozen', 'dragon', 'drawing',
  'dream', 'drink', 'drive', 'during', 'eager', 'early', 'easily', 'eastern', 'economy',
  'edition', 'effect', 'effort', 'either', 'eleven', 'emerge', 'employ', 'empty', 'enable',
  'energy', 'engine', 'enough', 'enter', 'entire', 'equal', 'escape', 'estate', 'ethics',
  'evening', 'event', 'every', 'exact', 'example', 'except', 'excite', 'exist', 'expand',
  'expect', 'expert', 'explain', 'export', 'express', 'extend', 'fabric', 'factor', 'family',
  'famous', 'farmer', 'fashion', 'faster', 'father', 'favour', 'feature', 'figure', 'filter',
  'final', 'finger', 'finish', 'flavour', 'flight', 'flower', 'follow', 'forest', 'forget',
  'formal', 'format', 'former', 'fortune', 'forward', 'fossil', 'found', 'fresh', 'friend',
  'front', 'frozen', 'fruit', 'future', 'garden', 'gather', 'gentle', 'german', 'giant',
  'given', 'glass', 'global', 'golden', 'govern', 'grade', 'grain', 'grand', 'grant', 'graph',
  'grass', 'great', 'green', 'ground', 'group', 'growth', 'guard', 'guess', 'guide', 'habit',
  'handle', 'happen', 'happy', 'harbour', 'harvest', 'health', 'heart', 'heavy', 'height',
  'helmet', 'herself', 'hidden', 'higher', 'highway', 'history', 'holiday', 'honest', 'honour',
  'hoping', 'horizon', 'hunter', 'husband', 'ignore', 'image', 'imagine', 'impact', 'import',
  'improve', 'include', 'income', 'increase', 'indeed', 'indoor', 'industry', 'infant',
  'inform', 'inner', 'input', 'insect', 'inside', 'insist', 'inspire', 'install', 'instead',
  'intend', 'invest', 'invite', 'island', 'itself', 'jacket', 'journey', 'joyful', 'judge',
  'junior', 'justice', 'keeper', 'kitchen', 'knight', 'knowledge', 'ladder', 'language',
  'laptop', 'larger', 'latter', 'launch', 'layer', 'leader', 'league', 'learn', 'leather',
  'leave', 'legend', 'length', 'lesson', 'letter', 'level', 'liberty', 'library', 'licence',
  'lifted', 'lights', 'likely', 'limit', 'linear', 'liquid', 'listen', 'little', 'living',
  'local', 'locate', 'logic', 'longer', 'looking', 'lower', 'loyal', 'lucky', 'lunar',
  'machine', 'magnet', 'maintain', 'major', 'making', 'manage', 'manner', 'marble', 'margin',
  'market', 'master', 'matter', 'mature', 'meadow', 'measure', 'medical', 'medium', 'member',
  'memory', 'mental', 'mention', 'merchant', 'metal', 'method', 'middle', 'might', 'mineral',
  'minute', 'mirror', 'mission', 'mixture', 'mobile', 'modern', 'modest', 'moment', 'monitor',
  'monster', 'month', 'morning', 'mother', 'motion', 'mountain', 'moving', 'museum', 'music',
  'mutual', 'mystery', 'narrow', 'nation', 'native', 'nature', 'nearby', 'needle', 'neither',
  'nephew', 'nerve', 'network', 'neutral', 'never', 'newer', 'nicely', 'night', 'noble',
  'noise', 'normal', 'north', 'notice', 'novel', 'number', 'object', 'observe', 'obtain',
  'occur', 'ocean', 'offer', 'office', 'often', 'olive', 'online', 'opening', 'operate',
  'opinion', 'oppose', 'option', 'orange', 'orbit', 'order', 'organ', 'origin', 'other',
  'outdoor', 'output', 'outside', 'overcome', 'oxygen', 'pacific', 'packet', 'palace', 'panel',
  'paper', 'parent', 'partly', 'passage', 'patient', 'pattern', 'pause', 'payment', 'peace',
  'pencil', 'people', 'pepper', 'perfect', 'perhaps', 'period', 'permit', 'person', 'phrase',
  'picture', 'piece', 'pilot', 'pioneer', 'plain', 'planet', 'plant', 'plastic', 'plate',
  'player', 'please', 'plenty', 'pocket', 'poetry', 'point', 'police', 'policy', 'polish',
  'popular', 'portion', 'position', 'possible', 'potato', 'powder', 'power', 'praise',
  'precise', 'prefer', 'prepare', 'present', 'pretty', 'prevent', 'price', 'pride', 'primary',
  'print', 'prison', 'private', 'prize', 'problem', 'process', 'produce', 'profile', 'profit',
  'program', 'project', 'promise', 'proper', 'protect', 'proud', 'provide', 'public',
  'publish', 'purple', 'purpose', 'puzzle', 'quality', 'quarter', 'question', 'quickly',
  'quiet', 'radio', 'rainbow', 'raise', 'random', 'range', 'rapid', 'rather', 'reach', 'react',
  'ready', 'reason', 'recall', 'receive', 'recent', 'record', 'reduce', 'reflect', 'reform',
  'refuse', 'regard', 'region', 'regret', 'regular', 'reject', 'relate', 'relax', 'release',
  'remain', 'remember', 'remind', 'remote', 'remove', 'repair', 'repeat', 'replace', 'reply',
  'report', 'request', 'require', 'rescue', 'research', 'reserve', 'resist', 'resolve',
  'resource', 'respect', 'respond', 'result', 'retain', 'return', 'reveal', 'review', 'reward',
  'rhythm', 'rider', 'ridge', 'right', 'rising', 'river', 'robot', 'rocket', 'rolling',
  'roman', 'rough', 'round', 'route', 'royal', 'rubber', 'runner', 'rural', 'sacred', 'safety',
  'salary', 'sample', 'sandy', 'satisfy', 'scale', 'scatter', 'scene', 'scheme', 'school',
  'science', 'score', 'screen', 'search', 'season', 'second', 'secret', 'section', 'secure',
  'select', 'senior', 'sense', 'sentence', 'series', 'serious', 'serve', 'settle', 'seven',
  'severe', 'shadow', 'shallow', 'shape', 'share', 'sharp', 'sheet', 'shelter', 'shift',
  'shine', 'shirt', 'shock', 'shore', 'short', 'should', 'shoulder', 'signal', 'silent',
  'silver', 'similar', 'simple', 'single', 'sister', 'sitting', 'situation', 'sketch',
  'slight', 'slope', 'small', 'smart', 'smile', 'smoke', 'smooth', 'social', 'society',
  'softly', 'solar', 'soldier', 'solid', 'solve', 'somehow', 'sorry', 'sound', 'source',
  'south', 'space', 'spark', 'speak', 'special', 'speech', 'speed', 'spend', 'sphere',
  'spirit', 'split', 'spoke', 'spread', 'spring', 'square', 'stable', 'staff', 'stage',
  'stand', 'start', 'state', 'station', 'steady', 'steel', 'stone', 'storage', 'store',
  'storm', 'story', 'straight', 'strange', 'stream', 'street', 'stress', 'strike', 'string',
  'strong', 'studio', 'study', 'stuff', 'style', 'subject', 'submit', 'succeed', 'sudden',
  'suffer', 'sugar', 'suggest', 'summer', 'summit', 'sunny', 'super', 'supply', 'support',
  'suppose', 'surface', 'surprise', 'survey', 'survive', 'sweet', 'switch', 'symbol', 'system',
  'table', 'tablet', 'tackle', 'talent', 'target', 'taught', 'teach', 'teacher', 'tender',
  'tennis', 'tension', 'theory', 'thing', 'think', 'third', 'thorough', 'though', 'thread',
  'threat', 'throat', 'through', 'thumb', 'thunder', 'ticket', 'tiger', 'timber', 'timing',
  'tissue', 'title', 'today', 'together', 'tomorrow', 'tongue', 'tonight', 'tools', 'topic',
  'total', 'touch', 'toward', 'tower', 'town', 'trace', 'track', 'trade', 'traffic', 'trail',
  'train', 'transfer', 'travel', 'treat', 'trend', 'trial', 'tribe', 'trigger', 'trouble',
  'truck', 'truly', 'trust', 'truth', 'tunnel', 'turkey', 'twice', 'twist', 'typical',
  'unable', 'uncle', 'under', 'unique', 'united', 'unless', 'unlike', 'until', 'update',
  'upper', 'upset', 'urban', 'useful', 'usual', 'valley', 'value', 'vapour', 'variety',
  'various', 'vehicle', 'velvet', 'vendor', 'venture', 'verse', 'version', 'vessel', 'veteran',
  'victory', 'video', 'village', 'violet', 'virtue', 'vision', 'visit', 'visual', 'vital',
  'voice', 'volume', 'voyage', 'waiting', 'walking', 'wander', 'warmth', 'waste', 'watch',
  'water', 'weather', 'weekly', 'weight', 'welcome', 'western', 'whether', 'widely', 'widow',
  'width', 'willing', 'window', 'winner', 'winter', 'wisdom', 'within', 'without', 'wonder',
  'wooden', 'worker', 'world', 'worry', 'worth', 'writer', 'yellow', 'yield', 'young',
]);

/** Every word available before any exclusion is applied. */
export const WORD_POOL_SIZE = WORDS.length;

/**
 * The longest word in the pool (9: 'knowledge', 'situation'), whatever subset a
 * dictionary draws. The chain strip sizes its chips from it, so no word a table
 * can hold overflows its chip.
 */
export const LONGEST_WORD_LENGTH = WORDS.reduce((longest, word) => Math.max(longest, word.length), 0);

/**
 * The first `count` dictionary words, skipping any the caller withholds.
 *
 * `exclude(word)` exists for exactly one caller: `generateDictionary` uses it
 * to keep the forced-collision bucket pristine. See the note there.
 */
export function generateWordList({ count = 240, exclude = () => false } = {}) {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error('generateWordList: count must be a positive integer');
  }
  if (count > WORDS.length) {
    throw new Error(`generateWordList: count exceeds the ${WORDS.length}-word pool`);
  }

  const words = [];
  for (const word of WORDS) {
    if (words.length === count) break;
    if (exclude(word)) continue;
    words.push(word);
  }
  if (words.length < count) {
    throw new Error('generateWordList: exclude withheld too many words to reach count');
  }
  return words;
}

/**
 * `modulus: 1009` and `base: 31` are the pair RollingHash.test.js uses to
 * demonstrate a real, non-mocked collision, so the exhibit runs on the same
 * arithmetic the core's own suite already pins.
 */
export const DEFAULT_HASH_CONFIG = { base: 31, modulus: 1009 };

/**
 * 157 buckets against a 240-word dictionary is a load factor of about 1.53.
 *
 * That number is a claim the exhibit has to stand behind. The source project
 * describes "a fast average-case word lookup", and average-case speed is
 * exactly what load factor governs: at ~1.5 a typical lookup walks one or two
 * nodes. An earlier 61-bucket version sat at 3.93, which made for dramatic
 * eight-deep chains but quietly contradicted the claim on the plaque.
 * 1.53 still leaves plenty of visible chaining — collisions are common well
 * below load factor 1 — while being honest about the cost.
 */
export const DEFAULT_BUCKET_COUNT = 157;

export const DEFAULT_DICTIONARY_SIZE = 240;

/**
 * Two real English words that genuinely collide under DEFAULT_HASH_CONFIG at
 * DEFAULT_BUCKET_COUNT — the exhibit's deliberate way in to a forced
 * collision, rather than hoping a visitor stumbles onto one.
 *
 * They are ordinary and unrelated on purpose. That is the lesson: a hash
 * function does not collide words because they look alike, it collides them
 * because arithmetic modulo a bucket count has no respect for meaning.
 */
export const COLLISION_PAIR = ['accept', 'bring'];

/** The bucket `COLLISION_PAIR` lands in under a given hash config/bucket count. */
export function collisionBucket({ base, modulus } = DEFAULT_HASH_CONFIG, buckets = DEFAULT_BUCKET_COUNT) {
  const rh = new RollingHash({ base, modulus });
  const value = rh.hash(COLLISION_PAIR[0]);
  return ((value % buckets) + buckets) % buckets;
}

/**
 * The dictionary the exhibit preloads: the word list minus anything that would
 * land in `COLLISION_PAIR`'s own bucket.
 *
 * Reserving that bucket is what makes the forced collision legible. If
 * ordinary dictionary words already occupied it, the two forced words would
 * arrive partway down an existing chain instead of filling an empty bucket
 * from 0 to 1 to 2 while the visitor watches — and a deep enough chain could
 * push the second word past the chain strip's rendered depth, so it would
 * silently fail to appear at all. Both members of the pair are themselves in
 * that bucket, so this exclusion also keeps them out of the preload.
 */
export function generateDictionary({
  count = DEFAULT_DICTIONARY_SIZE, base = DEFAULT_HASH_CONFIG.base, modulus = DEFAULT_HASH_CONFIG.modulus,
  buckets = DEFAULT_BUCKET_COUNT,
} = {}) {
  const reserved = collisionBucket({ base, modulus }, buckets);
  const rh = new RollingHash({ base, modulus });
  const bucketOf = (word) => {
    const value = rh.hash(word);
    return ((value % buckets) + buckets) % buckets;
  };
  return generateWordList({ count, exclude: (word) => bucketOf(word) === reserved });
}
