/**
 * The URL of a file in `public/`, under whatever base the site is deployed at.
 *
 * ## Why this exists
 *
 * The fonts and the character model used to be named by root-absolute paths
 * (`'/fonts/Inter-Regular.ttf'`). Those work on `localhost`, where the site is the
 * whole origin, and 404 on GitHub Pages, where it lives one directory down at
 * `mahitp.github.io/computation-museum/`: the browser asks for
 * `mahitp.github.io/fonts/...`, which is another site's namespace. Boot then fails
 * at the font check with nothing the visitor can do about it.
 *
 * Vite already knows the base. `vite.config.js` sets `base: './'`, so a build
 * exposes `import.meta.env.BASE_URL === './'` and every bundled asset is relative to
 * the page. In dev the server mounts at `/` and `BASE_URL` is `'/'`. Files in
 * `public/` are not bundled, so nothing rewrites a path written by hand in source —
 * this function is the one place that prefixes them.
 *
 * ## Why the result is absolute when a document exists
 *
 * A relative URL means "relative to whoever resolves it". The page resolves against
 * `document.baseURI`; a worker resolves against its own script URL, which for
 * troika's typesetting worker is a `blob:` URL with no directory to be relative to.
 * troika does absolutize font URLs on the main thread before posting them (its
 * `toAbsoluteURL`), but `Assets.loadFont` fetches the same string at boot and troika
 * caches fonts by it, so resolving once here gives every consumer one spelling of
 * each file instead of relying on each of them to resolve it identically. Without a
 * document (Node, the tests) the relative form is returned.
 */

const BASE_URL = (import.meta.env && import.meta.env.BASE_URL) || '/';

/**
 * `path` is relative to `public/`; a leading `/` is tolerated and stripped, so an
 * old-style root-absolute spelling cannot sneak past the base. `base` and `baseURI`
 * are injectable so the deployed case can be exercised in Node.
 */
export function assetUrl(path, { base = BASE_URL, baseURI = globalThis.document?.baseURI } = {}) {
  const prefix = String(base || '/');
  const dir = prefix.endsWith('/') ? prefix : `${prefix}/`;
  const rel = `${dir}${String(path).replace(/^\/+/, '')}`;
  try {
    return baseURI ? new URL(rel, baseURI).href : rel;
  } catch {
    // A baseURI that is not an absolute URL (about:srcdoc in some sandboxed
    // frames): the relative form still resolves correctly in the page itself.
    return rel;
  }
}
