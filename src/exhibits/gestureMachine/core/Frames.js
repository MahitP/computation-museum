/**
 * The only thing in this exhibit that is "recorded" rather than computed:
 * a handful of small, deterministic RGB pixel buffers standing in for
 * camera frames of a hand making rock, paper, or scissors. The real
 * project reads these from a live camera through OpenCV; this museum
 * installation has no camera, so these frames are generated arithmetically
 * from simple geometry (a filled circle, a filled square, a pair of
 * crossing diagonal bars) rather than captured — and kept intentionally
 * tiny, a coarse `FRAME_SIZE`-square grid, to keep the recorded payload
 * small. `Preprocess.js` and `Classifier.js` are the genuine, tested code;
 * this file is the only place standing in for something that used to be
 * a camera.
 */

export const FRAME_SIZE = 16;
export const GESTURES = ['rock', 'paper', 'scissors'];

const BACKGROUND = [255, 255, 255];
const FOREGROUND = [60, 60, 60];

function blankFrame() {
  const data = new Uint8Array(FRAME_SIZE * FRAME_SIZE * 3);
  for (let i = 0; i < FRAME_SIZE * FRAME_SIZE; i += 1) {
    data[i * 3] = BACKGROUND[0];
    data[i * 3 + 1] = BACKGROUND[1];
    data[i * 3 + 2] = BACKGROUND[2];
  }
  return data;
}

function paint(data, x, y) {
  const i = (y * FRAME_SIZE + x) * 3;
  data[i] = FOREGROUND[0];
  data[i + 1] = FOREGROUND[1];
  data[i + 2] = FOREGROUND[2];
}

/** A filled disc of `radius`, centred — stands in for a closed fist. */
function frameRock(radius) {
  const data = blankFrame();
  const centre = (FRAME_SIZE - 1) / 2;
  for (let y = 0; y < FRAME_SIZE; y += 1) {
    for (let x = 0; x < FRAME_SIZE; x += 1) {
      const dx = x - centre;
      const dy = y - centre;
      if (dx * dx + dy * dy <= radius * radius) paint(data, x, y);
    }
  }
  return data;
}

/** A filled square inset by `margin` on every side — stands in for a flat, open palm. */
function framePaper(margin) {
  const data = blankFrame();
  for (let y = margin; y < FRAME_SIZE - margin; y += 1) {
    for (let x = margin; x < FRAME_SIZE - margin; x += 1) {
      paint(data, x, y);
    }
  }
  return data;
}

/** Two crossing diagonal bars of half-`thickness` — stands in for open scissor blades. */
function frameScissors(thickness) {
  const data = blankFrame();
  for (let y = 0; y < FRAME_SIZE; y += 1) {
    for (let x = 0; x < FRAME_SIZE; x += 1) {
      if (Math.abs(x - y) <= thickness || Math.abs(x + y - (FRAME_SIZE - 1)) <= thickness) {
        paint(data, x, y);
      }
    }
  }
  return data;
}

function labeled(gesture, data) {
  return { gesture, width: FRAME_SIZE, height: FRAME_SIZE, data };
}

/**
 * Nine recorded frames, three per gesture at slightly different sizes —
 * "a hand didn't hold perfectly still" is the closest thing to realism
 * this reconstruction claims, and it is exactly why the classifier has to
 * do real work rather than match one fixed template.
 */
export const RECORDED_FRAMES = [
  labeled('rock', frameRock(4)),
  labeled('rock', frameRock(5)),
  labeled('rock', frameRock(6)),
  labeled('paper', framePaper(0)),
  labeled('paper', framePaper(1)),
  labeled('paper', framePaper(2)),
  labeled('scissors', frameScissors(1)),
  labeled('scissors', frameScissors(2)),
  labeled('scissors', frameScissors(3)),
];

export function framesFor(gesture) {
  return RECORDED_FRAMES.filter((f) => f.gesture === gesture);
}
