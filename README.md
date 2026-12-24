# The Computation Museum

**[museum.mahit.dev](https://museum.mahit.dev/)**

[![The museum seen from above with its roof off](public/site/card.jpg)](https://museum.mahit.dev/)

A 3D museum you walk through in the browser. Its sixteen exhibits run real
implementations of the computer science behind them: a parser that builds its tree while
you watch, searches racing through one maze, a hash table you can force into collisions.
Nothing is a recorded animation of an algorithm.

By Mahit Pulavarthi, a high school student in New Jersey.
[GitHub](https://github.com/MahitP) and
[LinkedIn](https://www.linkedin.com/in/mahit-pulavarthi-829738277/).

It works on a computer, a tablet, or a phone held sideways. Most of the exhibits also work
on a page of their own.

## Running it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build
npm test           # unit tests (vitest)
npm run e2e        # end-to-end tests (playwright, needs Chrome)
```

Every push to `main` is tested, built and published by
[the workflow](.github/workflows/pages.yml).

## Controls

| | Keyboard and mouse | Touch |
|---|---|---|
| Walk | `W A S D` or arrows, `Shift` to run | the stick, pushed right out to run |
| Look | mouse after a click, or `,` `.` `PageUp` `PageDown` | drag |
| Use an exhibit | `E`, then the keys on its console | the Use button, then its buttons |
| See it closer | | pinch, then drag |
| Step back, or menu | `Esc` | Step back, Menu |
| Map and tour | `G` | Map |
| Sound | `M` | the speaker button |

The museum can be walked with a keyboard alone.

## The exhibits

| Room | Exhibit | What it runs |
|---|---|---|
| Atrium | Hello World | My first commit, stepped line by line |
| Foundations | Expression Parser | Tokenizer, precedence-climbing parser, evaluator |
| Algorithms | Maze Explorer | BFS, DFS and A\* on one maze, node counts compared |
| Algorithms | 2048 | Merge and spawn rules with a lock matrix |
| Algorithms | Connect Four | Gravity-fed board, win scan as its own core |
| Data Structures | Spell Checker | Hashing, buckets, forced collisions, probe counts |
| Data Structures | Structure Race | Array against linked list against hash table |
| Graphics | Paint Studio | Document model, history stacks, dirty regions |
| Graphics | Graphics2D Laboratory | Bresenham and scanline fill, one pixel at a time |
| Graphics | Layout Solver | Constraint solving as a settling system |
| Artificial Intelligence | Gesture Machine | A webcam pipeline's stages, reconstructed. No camera and no network, and the plaque says so |
| Software Architecture | Music Box | Lookahead audio scheduling in two lanes |
| Software Architecture | Blackjack Architecture | Six classes, their messages traced as light |
| Gallery | Tic-Tac-Toe | Exhaustive minimax, with and without alpha-beta |
| Gallery | Blackjack | Played on the Architecture room's own `Deck` and `Dealer` |
| Future Experiments | Engine Telemetry | This museum, measured by itself |

## How it is put together

**Every exhibit is a pure logic core and a 3D presenter.** A core is plain JavaScript that
imports nothing from three.js, the physics engine or the page. It exposes `reset()`,
`step()`, `state` and `events`, and is unit tested on its own. A presenter owns the
geometry and turns the core's events into a lit tile, a moving part or a readout. So a
floor tile lights because the open set popped that node, not because someone timed it to.
Tests fail the build if a core imports a renderer, or if a registered exhibit has no core.

```
src/
  core/        loop, renderer, input, physics, interaction, quality
  character/   locomotion, animation, camera
  world/       rooms, lighting, the large installations
  exhibits/    one directory per exhibit: core/ and presenter/
  ui3d/        signs, plaques and labels inside the building
  ui/          loader, menu, map and tour, touch controls
  audio/       the sound runtime (its decisions are in core/audio/)
  site/        the front page and the exhibit pages
```

Some decisions worth knowing about:

- **Nothing is fetched from anyone else.** Fonts, models and music ship with the site, and
  an end-to-end test fails on any request to another origin.
- **A fixed 60 Hz simulation** with interpolated drawing, so movement is the same on every
  display.
- **Only the room you are in and what you can see from it is drawn**, and quality follows
  measured frame time rather than a guess about the hardware.
- **Reduced motion is honoured**: anything that moves without being asked to, stops.
- **Labels are read at a size worked out from the camera and the window**
  (`src/core/DockFraming.js`). A window too small to read them in is told so. On a touch
  screen a pinch brings the console closer instead.
- **Touch buttons come from the consoles.** `src/ui/TouchControls.js` builds them from the
  key legend each exhibit prints, so the two cannot disagree.

`HelloWorld.java`, in the atrium, is my actual first program from
[`MahitP/hello-world`](https://github.com/MahitP/hello-world), uneven tabs included.

## Pictures and music

The front page's pictures are photographs of the running museum, and the music is composed
by a script:

```bash
node scripts/cutaway.mjs http://localhost:5623/museum.html   # the building and the exhibits
node scripts/card.mjs http://localhost:5623/                 # the link preview
node scripts/compose-music.mjs                               # needs ffmpeg
```

## Credits

See [CREDITS.md](CREDITS.md) for the character model, typefaces and libraries.
