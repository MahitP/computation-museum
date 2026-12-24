import { describe, it, expect } from 'vitest';
import { assetUrl } from '../../src/core/assetUrl.js';

describe('assetUrl', () => {
  it('lands under the GitHub Pages sub-path in a build, not at the origin root', () => {
    // The deployed case that used to 404: a build's BASE_URL is './', and the page
    // is one directory below the origin.
    expect(assetUrl('fonts/a.ttf', {
      base: './', baseURI: 'https://mahitp.github.io/computation-museum/',
    })).toBe('https://mahitp.github.io/computation-museum/fonts/a.ttf');
  });

  it('resolves to the origin root in dev, where the server mounts at /', () => {
    // Dev's BASE_URL is '/', so even a page at a deeper path asks the root.
    expect(assetUrl('fonts/a.ttf', { base: '/', baseURI: 'http://localhost:5173/x/' }))
      .toBe('http://localhost:5173/fonts/a.ttf');
  });

  it('returns the relative form when there is no document to resolve against', () => {
    expect(assetUrl('fonts/a.ttf', { base: './', baseURI: null })).toBe('./fonts/a.ttf');
    expect(assetUrl('fonts/a.ttf', { base: './', baseURI: '' })).toBe('./fonts/a.ttf');
  });

  it('strips a leading slash, so an old root-absolute spelling still honours the base', () => {
    expect(assetUrl('/fonts/a.ttf', { base: './', baseURI: null })).toBe('./fonts/a.ttf');
    expect(assetUrl('//models/m.glb', {
      base: './', baseURI: 'https://mahitp.github.io/computation-museum/',
    })).toBe('https://mahitp.github.io/computation-museum/models/m.glb');
  });

  it('tolerates a base without its trailing slash', () => {
    expect(assetUrl('audio/x.ogg', { base: '/computation-museum', baseURI: 'https://h.example/' }))
      .toBe('https://h.example/computation-museum/audio/x.ogg');
  });

  it('falls back to the relative form when baseURI is not an absolute URL', () => {
    expect(assetUrl('fonts/a.ttf', { base: './', baseURI: 'not a url' })).toBe('./fonts/a.ttf');
  });

  it('defaults to the bundler base, which is / under the test runner', () => {
    // No document in Node, so this is the relative form of the runner's BASE_URL.
    expect(assetUrl('fonts/a.ttf')).toBe('/fonts/a.ttf');
  });
});
