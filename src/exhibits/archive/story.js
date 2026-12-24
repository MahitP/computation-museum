/**
 * The Archive's biographical content, in Mahit's own voice, and where it came from.
 *
 * ## Sources, and the rule
 *
 *  - **[PDF]** — "Mahit Pulavarthi Portfolio.pdf", supplied 2026-07-29. His own
 *    document; authoritative, and the newest word where it disagrees with anything.
 *  - **[SAID]** — written by Mahit in conversation, 2026-07-29, answering a specific
 *    question. Edited for length only.
 *  - **[REPO]** — derived from the repository corpus in `corpus.js`.
 *
 * Nothing here has any other source. Where a fact was asserted but not verifiable it
 * is absent, not softened: Harvard CS50 appears only as "in progress" with no date and
 * no artefact, because that is exactly as much as is known.
 *
 * ## First person, on instruction
 *
 * This file was third person until Mahit asked for the museum to speak as him. That
 * was the right call and the rewrite is not cosmetic — "he taught himself Python" is a
 * label on a specimen, and "I got tired of just playing games and decided I wanted to
 * make them instead" is a person telling you something. The building's institutional
 * voice still exists; it lives in `briefings.js` and describes the *exhibits*.
 *
 * ## The instruction that governs the prose
 *
 * Verbatim, because it is easy to drift from: "Don't optimize these reflections to
 * make me sound impressive. Optimize them to make me sound genuine. If something is
 * more interesting because it's honest rather than polished, prefer the honest
 * version." And: the museum "should never become a museum *about* me. It should remain
 * a museum about computer science, engineering, and problem solving."
 *
 * So there is no achievement language here, the bugs are named, and the room is
 * smaller than the sum of the wings.
 *
 * ## What stays out
 *
 * Anything that identifies more than it explains: this site is public. Courses are part
 * of a learning story in a way a score is not, and a state is near enough for a place.
 */

/** Who I am, at the door. [PDF] + [SAID] */
export const IDENTITY = Object.freeze({
  name: 'Mahit Pulavarthi',
  standing: 'High school student in New Jersey',
  focus: '"I like taking things apart. If a library solves a problem, my first instinct is to wonder how."',
  primary: 'Java is my main language, with ongoing work in Python, C, C++ and HTML/CSS.',
});

/**
 * The human core: the five things a visitor cannot get from a repository.
 *
 * These are the answers to why-computer-science, why-teach, what-the-move-changed,
 * what-excites-him and what-he-is-aiming-at. All [SAID]. Trimmed, never embellished —
 * where a sentence here is plainer than it could be, that is the instruction being
 * followed rather than a gap.
 */
export const CORE = Object.freeze([
  {
    id: 'why',
    heading: 'Why I build',
    body: 'I got tired of just playing games and decided I wanted to make them instead. I started experimenting in Roblox Studio, and the moment I saw my own code affect something on screen, I was hooked. I wanted to understand what was happening beneath the game engine itself, which is what led me to teach myself Python in sixth grade.\n\nI enjoy taking things apart. If a library solves a problem, my first instinct is usually to wonder how it solves it. Building those pieces myself — even when a library already exists — has consistently taught me far more than treating them as black boxes.\n\nI lose track of time when I am building something from scratch. Finding out why something works is as rewarding to me as making it work.',
  },
  {
    id: 'teach',
    heading: 'Why I teach',
    body: 'Whether I am teaching kids at Code Ninjas, tutoring SAT mathematics, designing chess lessons or leading a Taekwondo class, the challenge is the same: if a seven-year-old does not understand what I am explaining, then I probably do not understand it well enough myself.\n\nTeaching forces me to remove the jargon and focus on the core idea. It has made me a better communicator, but more importantly it has made me a better engineer. Explaining something clearly is often harder than building it.',
  },
  {
    id: 'schools',
    heading: 'Two schools',
    body: 'Meridian School in Hyderabad gave me a strong mathematical foundation and taught me to think rigorously about problems. Moving to high school in New Jersey shifted me toward project-based learning, collaboration, and building complete systems rather than only solving individual problems.\n\nThe combination is how I approach engineering now. I try to keep the analytical mindset I built in India while taking on the practical, iterative approach I have learnt here.',
  },
  {
    id: 'ahead',
    heading: 'What I am working toward',
    body: 'In ten years I want to be the kind of engineer who understands every layer of the systems I build — from low-level infrastructure and systems programming up to modern AI. I do not want to simply connect existing tools together; I want to understand the principles behind them well enough to design from first principles.\n\nNext is deeper systems programming in C and C++, and full-stack applications that use AI responsibly. And learning does not really stop: every project changes how I think about the next one, which is exactly what makes this worth doing.',
  },
]);

/**
 * The journey, in order, one station per moment that changed something.
 *
 * Eight stations rather than every year: a year only appears if something in it
 * changed how I work or where I was.
 */
export const TIMELINE = Object.freeze([
  {
    when: '2nd grade',
    title: 'New Jersey to Hyderabad',
    body: 'Born in New Jersey; I move to India and start at Meridian School, Hyderabad.',
    source: 'PDF',
  },
  {
    when: '6th grade',
    title: 'I teach myself Python',
    body: 'Roblox Studio first, then wanting to know what was underneath the engine. Nobody assigned it — the first language I chose rather than was given.',
    source: 'PDF + SAID',
  },
  {
    when: '2023',
    title: 'Machine learning, at a school hackathon',
    body: 'A rock-paper-scissors game that reads hand gestures from a webcam — Python, TensorFlow, OpenCV. Third in Design Thinking in AI; Math-E-Magician of the Year.',
    source: 'PDF',
  },
  {
    when: 'September 2024',
    title: 'Back to New Jersey, in 10th grade',
    body: 'I return to the United States after eight years and start again at a new high school.',
    source: 'PDF',
  },
  {
    when: '2024 — 2026',
    title: 'Java, and depth over syntax',
    body: 'AP Computer Science A and Principles. My Java work grows from array drills to hash tables, sequencers, undo stacks and game loops.',
    source: 'PDF + REPO',
  },
  {
    when: '2025 — 2026',
    title: 'Learning past the tutorial',
    body: 'Independent study in generative AI with Google, and Claude 101 with Anthropic. Harvard CS50, in progress.',
    source: 'PDF + SAID',
  },
  {
    when: '2026',
    title: 'I start teaching it',
    body: 'SAT mathematics on Schoolhouse.world, then instructing ages 5 to 14 at Code Ninjas — Scratch, Python, Java, Lua, robotics, cryptography.',
    source: 'PDF',
  },
  {
    when: 'Now',
    title: 'Building for people who are not me',
    body: 'A volunteer coordination tool for my community, in progress and not yet released. And this building.',
    source: 'SAID',
  },
]);

/**
 * How I learn, which the record actually shows.
 *
 * The pattern worth naming is that the self-directed items outnumber the assigned
 * ones, and that the end of learning something is usually teaching it.
 */
export const LEARNING = Object.freeze([
  { label: 'I taught myself', detail: 'Python from the 6th grade. Later C, C++ and HTML/CSS alongside Java.' },
  { label: 'Coursework', detail: 'AP Computer Science A and AP Computer Science Principles.' },
  { label: 'Independent study', detail: 'Introduction to Generative AI (Google). Claude 101 (Anthropic). Harvard CS50, in progress.' },
  { label: 'Then I teach it', detail: 'Ages 5–14 at Code Ninjas. SAT mathematics on Schoolhouse.world. An eight-week chess curriculum I wrote myself.' },
  { label: 'Away from the keyboard', detail: 'Black belt in Taekwondo after eight years, running classes when the instructor was away. Chess. A Rubik’s cube under thirty seconds by CFOP. Around 91 hours volunteered.' },
]);

/**
 * Six principles, each cited rather than asserted.
 *
 * This is the part of a portfolio that usually turns into adjectives. The rule: a
 * principle only earns a plinth if a specific, checkable artefact demonstrates it, and
 * the artefact is engraved underneath. Anyone can say they measure things; the hash
 * table that took 143,091 words with a longest chain of 5 is why the claim stands.
 * Remove the evidence and the principle should come off the floor.
 *
 * The last two came from asking Mahit what had gone wrong rather than what had gone
 * well, and they are the most honest things in the room.
 *
 * ## `wing`: where each one stands
 *
 * All six used to stand in one row in the Archive, which made a corridor of aphorisms
 * and stated the conclusions before a visitor had seen any evidence. Each now stands in
 * the wing whose exhibits demonstrate it, so the claim and its proof are in the same
 * room. "Say which parts are yours." stays in the Archive because its evidence *is* the
 * provenance ledger on that wall.
 *
 * Three wings — graphics, artificialIntelligence and future — get no plinth. That is
 * deliberate: a principle is only worth standing up next to evidence that actually
 * proves it, and inventing two more to fill the empty rooms would be exactly the
 * adjective-generation this whole fixture exists to avoid.
 */
export const PHILOSOPHY = Object.freeze([
  {
    principle: 'Measure it.',
    wing: 'dataStructures',
    evidence: '143,091 words through my own hash table. Longest chain: 5. The number is the point.',
    source: 'PDF + SAID',
  },
  {
    principle: 'Build the thing itself.',
    wing: 'foundations',
    evidence: 'A lexer, a parser and a tree evaluator by hand, not a library call. Boards drawn from primitives.',
    source: 'PDF + REPO',
  },
  {
    principle: 'Understand it well enough to teach it.',
    wing: 'gallery',
    evidence: 'Ages 5 to 14 at Code Ninjas. SAT tutoring. An eight-week chess curriculum. Taekwondo classes run alone.',
    source: 'PDF',
  },
  {
    principle: 'Expect the unexpected.',
    wing: 'algorithms',
    evidence: 'My converter broke because I did not validate input. My grid game broke on assumptions about boundaries. Edge cases do not fix themselves.',
    source: 'SAID',
  },
  {
    principle: 'Nothing is ever finished.',
    wing: 'softwareArchitecture',
    evidence: 'Months later I come back, rethink the architecture, and rewrite parts of it. Every revision teaches me something.',
    source: 'SAID',
  },
  {
    principle: 'Say which parts are yours.',
    wing: 'archive',
    evidence: 'The ledger on the north wall of this room: nine ports, three hybrids, four instruments.',
    source: 'REPO',
  },
]);
