/**
 * The exhibits that can be used on a page, without the building. Each drives the same
 * core as the exhibit in the museum. The six missing ones are about watching a machine
 * run (a sequencer, a pipeline, the engine itself) and are shown as pictures instead.
 */
export const PLAY = {
  'hello-world': () => import('./helloWorld.js'),
  'expression-parser': () => import('./expression.js'),
  'maze-explorer': () => import('./maze.js'),
  'game-2048': () => import('./game2048.js'),
  'connect-4': () => import('./connect4.js'),
  'spell-checker': () => import('./spellChecker.js'),
  'structure-race': () => import('./structureRace.js'),
  'graphics2d-lab': () => import('./line.js'),
  'tic-tac-toe': () => import('./ticTacToe.js'),
  'blackjack-table': () => import('./blackjack.js'),
};

/** Mount exhibit `id` into `root` when it is about to be seen. */
export function mountWhenSeen(root, id) {
  const watch = new IntersectionObserver(async ([entry]) => {
    if (!entry.isIntersecting) return;
    watch.disconnect();
    (await PLAY[id]()).mount(root);
  }, { rootMargin: '200px' });
  watch.observe(root);
}
