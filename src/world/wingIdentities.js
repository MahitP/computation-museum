/**
 * What each wing is *about*, in the form of the question it answers.
 *
 * ## Why the names changed
 *
 * The wings used to be called Foundations, Algorithms, Data Structures, Graphics,
 * Artificial Intelligence, Software Architecture, Gallery and Future Experiments.
 * That is a course syllabus, and it was the real reason the museum read as "a
 * collection of projects sorted into categories" rather than a walk through ideas:
 * a visitor moved through *topics*, and inside each topic found *projects*. Neither a
 * topic nor a project is an idea.
 *
 * "Data Structures" tells a stranger nothing about why they should walk through the
 * door. "How does it find one thing among thousands?" tells them exactly why, and it
 * is a question they already have an intuition about — they have used a search box.
 *
 * The exhibits did not move. Only the frame did, and the frame is what makes a project
 * read as evidence for an idea instead of as the subject of the room.
 *
 * ## The three fields
 *
 *  - `question` — the wing's name now. Phrased so someone with no computer science can
 *    want the answer. Goes above the door, read before entering.
 *  - `idea` — the one thing they should leave the room knowing. Not a summary of the
 *    exhibits; the transferable point.
 *  - `topic` — the old syllabus name, kept deliberately. It is what a visitor needs in
 *    order to go and read more elsewhere, and dropping it would trade precision for
 *    approachability instead of getting both. It sits below the question, small.
 *
 * Order is walking order, west to east, which is also roughly the order Mahit met
 * these ideas.
 */
export const WING_IDENTITIES = Object.freeze({
  foundations: {
    question: 'How does a machine read what you wrote?',
    idea: 'Text has to become structure before it can become meaning.',
    topic: 'Foundations: parsing',
  },
  algorithms: {
    question: 'How does a machine decide what to do next?',
    idea: 'A decision is a search through everything that could happen next.',
    topic: 'Algorithms: state and search',
  },
  dataStructures: {
    question: 'How does it find one thing among thousands?',
    idea: 'Where you put something decides how long it takes to find it again.',
    topic: 'Data structures: hashing and cost',
  },
  graphics: {
    question: 'How does a flat screen become a picture?',
    idea: 'Every image is arithmetic performed on a grid of numbers.',
    topic: 'Graphics: rasterisation and state',
  },
  artificialIntelligence: {
    question: 'How does a machine learn to see?',
    idea: 'The model is the small part. Everything around it is the engineering.',
    topic: 'Machine learning: pipelines',
  },
  softwareArchitecture: {
    question: 'Why does working code become unmanageable?',
    idea: 'Structure is what lets a program keep changing after it works.',
    topic: 'Architecture: responsibility boundaries',
  },
  gallery: {
    question: 'Can you beat a program that cannot lose?',
    idea: 'Perfect play is a proof, not a difficulty setting.',
    topic: 'Adversarial search, playable',
  },
  future: {
    question: 'What does this building not know yet?',
    idea: 'A portfolio that presents itself as finished is claiming something untrue.',
    topic: 'Measurement, and what is next',
  },
});

/** What the walls are painted, where they are painted: the front page's own colours. */
export const PAINT = Object.freeze({ marigold: 0xffa51f, petrol: 0x12343b, screen: 0x1f6076, graphite: 0x24272b });

/** Walking order, west to east. */
export const WING_ORDER = Object.freeze([
  'foundations', 'algorithms', 'dataStructures', 'graphics',
  'artificialIntelligence', 'softwareArchitecture', 'gallery', 'future',
]);
