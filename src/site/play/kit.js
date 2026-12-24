/** Small DOM helpers the playable exhibits share. */

/** `el('button', { class: 'go', onclick: fn }, 'Run')` */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, '');
    else if (v !== false && v != null) node.setAttribute(k, v);
  }
  node.append(...children);
  return node;
}

export const button = (label, onclick, props = {}) => el('button', { type: 'button', class: 'btn', onclick, ...props }, label);

/** A line that says what just happened, read out by screen readers. */
export const status = (text = '') => el('p', { class: 'play-status', role: 'status' }, text);

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Calls `step` about `perSecond` times a second until it returns false, and returns a
 * function that stops it. With reduced motion the whole run happens at once.
 */
export function run(step, perSecond) {
  if (reducedMotion()) {
    while (step() !== false);
    return () => {};
  }
  let last = performance.now();
  let owed = 0;
  let id = requestAnimationFrame(function frame(now) {
    owed += Math.min(100, now - last) * (perSecond / 1000);
    last = now;
    for (; owed >= 1; owed -= 1) if (step() === false) return;
    id = requestAnimationFrame(frame);
  });
  return () => cancelAnimationFrame(id);
}

/** A canvas drawn in CSS pixels and redrawn when its width changes. `draw(ctx, width, height)` */
export function canvas(ratio, draw, props = {}) {
  const node = el('canvas', props);
  const paint = () => {
    const width = node.clientWidth;
    if (!width) return;
    const height = Math.round(width / ratio);
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    node.width = width * dpr;
    node.height = height * dpr;
    const ctx = node.getContext('2d');
    ctx.scale(dpr, dpr);
    draw(ctx, width, height);
  };
  node.style.aspectRatio = String(ratio);
  new ResizeObserver(paint).observe(node);
  return { node, paint };
}
