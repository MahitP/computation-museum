/**
 * Mahit's own voice, distributed through the building.
 *
 * The Archive is the biography room, but a person should not be quarantined in one
 * gallery — you accumulate an understanding of someone by walking. So every wing
 * carries at least one of these, and a visitor who tours the whole museum has been
 * told, in pieces, why any of it was built.
 *
 * ## Rules
 *
 *  - **First person, and his.** Every line below comes from what Mahit wrote on
 *    2026-07-29, edited only for length. Nothing here is a paraphrase dressed up as a
 *    quote, and nothing is invented. Where his answer covered a wing rather than a
 *    single exhibit, it is attached to that wing's most relevant exhibit.
 *  - **Honest over polished.** His instruction, verbatim: "Don't optimize these
 *    reflections to make me sound impressive. Optimize them to make me sound genuine.
 *    If something is more interesting because it's honest rather than polished, prefer
 *    the honest version." So the bugs stay in, the false starts stay in, and none of it
 *    is rewritten into achievement language.
 *  - **Subordinate to the exhibit.** Also his: the museum "should never become a
 *    museum *about* me." These panels are shorter than the briefings they stand
 *    opposite, sit on the far side of the dock, and are only legible close up. A
 *    visitor who ignores every one of them still gets the whole of the computer
 *    science.
 *
 * Keyed by exhibit id. An exhibit with no entry simply has no panel — the same
 * omit-when-absent rule the briefing sections use, so partial coverage reads as
 * deliberate rather than unfinished.
 *
 * Wing coverage, so this cannot silently regress to a few favourites:
 * Foundations, Algorithms, Data Structures, Graphics, Artificial Intelligence,
 * Software Architecture, Gallery, Future Experiments — all eight. Asserted by test.
 */
export const REFLECTIONS = Object.freeze({
  /* ---- Foundations ---- */
  'hello-world': {
    heading: 'Why I kept this',
    text: 'I kept Hello.java because I never wanted to forget where I started. I got tired of just playing games and decided I wanted to make them instead — Roblox Studio first, and the moment I saw my own code change something on screen I was hooked.',
  },
  'expression-parser': {
    heading: 'Why the hard way',
    text: 'Writing the lexer and parser by hand was much harder than using a library, but it gave me an understanding of parsing I could not have got by treating it as a black box. If a library solves a problem, my first instinct is to wonder how it solves it.',
  },

  /* ---- Algorithms ---- */
  'game-2048': {
    heading: 'What this taught me',
    text: 'Building 2048 and Connect 4 was not really about making games. Managing board state, shifting arrays, checking win conditions, thinking several moves ahead — that taught me much more than following a tutorial would have.',
  },
  'maze-explorer': {
    heading: 'A bug I remember',
    text: 'An earlier grid project of mine had a movement bug caused by assumptions I made about boundaries. Computers do exactly what you tell them to, and edge cases do not fix themselves. I rarely consider a project finished — months later I will come back and rewrite parts of it.',
  },

  /* ---- Data Structures ---- */
  'spell-checker': {
    heading: 'Why I measured it',
    text: 'I ran 143,091 words through my own hash table because I wanted to know whether the theory actually held up in practice. A maximum chain of five confirmed the hashing was working the way I intended. Measuring the result was as important as writing the code.',
  },

  /* ---- Graphics ---- */
  'paint-studio': {
    heading: 'The hardest part',
    text: 'The hardest part was not drawing — it was designing undo and redo efficiently. Saving whole canvas states gets expensive quickly, so I had to think about performance and responsiveness rather than only about whether the feature worked.',
  },

  /* ---- Software Architecture ---- */
  'blackjack-architecture': {
    heading: 'Why six classes',
    text: 'Blackjack started as one large program. As features piled up it got harder and harder to reason about. Splitting it into separate classes changed how manageable it was, and showed me why architecture matters long before a project becomes large.',
  },
  'music-box': {
    heading: 'What I look for',
    text: 'I lose track of time when I am building something from scratch. A sequencer, a parser, a simulation — I like understanding how every piece fits together, and finding out why something works is as rewarding to me as making it work.',
  },

  /* ---- Artificial Intelligence ---- */
  'gesture-machine': {
    heading: 'What surprised me',
    text: 'Working with TensorFlow and OpenCV taught me how messy the real world is. A model that performs perfectly under one set of conditions can struggle the moment the lighting changes or the camera moves. Building this made me appreciate how much engineering sits outside the model itself.',
  },

  /* ---- Gallery ---- */
  'tic-tac-toe': {
    heading: 'Letting people play',
    text: 'The fastest way to find problems in software is to let someone else use it. Real people consistently find edge cases and interactions I never considered. Every time somebody uses one of my projects I learn something about the code I wrote.',
  },

  /* ---- Future Experiments ---- */
  'engine-telemetry': {
    heading: 'What comes next',
    text: 'Next I want to go deeper into systems programming with C and C++, and keep building full-stack applications that use AI responsibly. The goal is not to use new technology — it is to understand how it works, when it should be used, and where its limits are.',
  },
});

/** The wing each reflected exhibit belongs to, so coverage can be asserted. */
export const REFLECTION_WINGS = Object.freeze({
  'hello-world': 'foundations',
  'expression-parser': 'foundations',
  'game-2048': 'algorithms',
  'maze-explorer': 'algorithms',
  'spell-checker': 'dataStructures',
  'paint-studio': 'graphics',
  'blackjack-architecture': 'softwareArchitecture',
  'music-box': 'softwareArchitecture',
  'gesture-machine': 'artificialIntelligence',
  'tic-tac-toe': 'gallery',
  'engine-telemetry': 'future',
});
