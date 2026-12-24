/**
 * The sixteen exhibits as the front page, the exhibit pages and the guide list them,
 * in walking order. What each one says is in exhibits/briefings.js and the rooms'
 * questions are in world/wingIdentities.js; this adds only what neither has.
 *
 * `demo` is what to type at the exhibit to set it going, for the guide's tour and for
 * the pictures (scripts/cutaway.mjs). `repo` is the project it came from, if one did.
 */
export const EXHIBITS = Object.freeze([
  { id: 'hello-world', wing: 'atrium', title: 'Hello World', repo: 'hello-world', demo: ['Enter'] },
  { id: 'expression-parser', wing: 'foundations', title: 'The Expression Parser', repo: 'expression-parser', demo: ['Enter'] },
  { id: 'maze-explorer', wing: 'algorithms', title: 'The Maze Explorer', repo: 'maze-explorer', demo: ['3', '=', '=', 'Enter'] },
  { id: 'game-2048', wing: 'algorithms', title: '2048', repo: 'game-2048', demo: ['a', 's', 'a', 's', 'd', 's', 'a', 's', 'a', 's', 'd', 's', 'a', 's', 'a', 'a', 's', 'a'] },
  { id: 'connect-4', wing: 'algorithms', title: 'Connect Four', repo: 'connect4', demo: ['4', '3', '4', '5', '5', '4', '3', '3', '6', '2', '5'] },
  { id: 'spell-checker', wing: 'dataStructures', title: 'The Spell Checker', repo: 'spell-checker', demo: ['a', 'n', 'i', 'm', 'a', 'l', 'Enter'] },
  { id: 'structure-race', wing: 'dataStructures', title: 'Structure Race', repo: 'spell-checker', demo: ['Enter'] },
  { id: 'paint-studio', wing: 'graphics', title: 'Paint Studio', repo: 'paint-program', demo: ['=', '=', ' ', 'd', 'd', 'd', 'w', 'w', 'w', ' ', 'd', 'd', 's', 's', 's', 's', 's', ' ', 'a', 'a', 'a', 'a', 'a', ' ', 'Enter'] },
  { id: 'graphics2d-lab', wing: 'graphics', title: 'Graphics2D Laboratory', repo: 'connect4', demo: ['2', 'r'] },
  { id: 'layout-solver', wing: 'graphics', title: 'Layout Solver', repo: 'tictactoe', demo: ['r'] },
  { id: 'gesture-machine', wing: 'artificialIntelligence', title: 'Gesture Machine', repo: 'rps-machine', demo: ['r'] },
  { id: 'music-box', wing: 'softwareArchitecture', title: 'Music Box', repo: 'music-box', demo: ['p'] },
  { id: 'blackjack-architecture', wing: 'softwareArchitecture', title: 'Blackjack Architecture', repo: 'blackjack-cli', demo: ['r'] },
  { id: 'tic-tac-toe', wing: 'gallery', title: 'Tic-Tac-Toe', repo: 'tictactoe', demo: ['1', '9'] },
  { id: 'blackjack-table', wing: 'gallery', title: 'Blackjack', repo: 'blackjack-cli', demo: ['h'] },
  { id: 'engine-telemetry', wing: 'future', title: 'Engine Telemetry', repo: null, demo: ['Enter'] },
]);

export const exhibitById = (id) => EXHIBITS.find((e) => e.id === id) ?? null;

export const GITHUB = 'https://github.com/MahitP';
export const LINKEDIN = 'https://www.linkedin.com/in/mahit-pulavarthi-829738277/';
