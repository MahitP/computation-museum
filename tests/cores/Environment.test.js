import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  gradientStops, sampleGradient, gradientCss, HAZE_FACTOR, SKY_INTENSITY, FOG,
  hazeColor, skyStops, fogColor,
} from '../../src/world/build/Environment.js';
import { PALETTE } from '../../src/world/build/Materials.js';

describe('gradientStops', () => {
  it('defaults to the palette cool sky, concrete horizon, and oak ground', () => {
    const stops = gradientStops();
    expect(stops[0].offset).toBe(0);
    expect(stops[0].color.getHex()).toBe(PALETTE.coolRamp[0]);
    expect(stops[1].offset).toBe(0.5);
    expect(stops[1].color.getHex()).toBe(PALETTE.concrete);
    expect(stops[2].offset).toBe(1);
    expect(stops[2].color.getHex()).toBe(PALETTE.oak);
  });

  it('accepts overrides for each stop', () => {
    const stops = gradientStops({ sky: 0x111111, horizon: 0x222222, ground: 0x333333 });
    expect(stops.map((s) => s.color.getHex())).toEqual([0x111111, 0x222222, 0x333333]);
  });
});

describe('sampleGradient', () => {
  const stops = gradientStops();

  it('returns the first stop colour at t=0', () => {
    expect(sampleGradient(stops, 0).getHex()).toBe(stops[0].color.getHex());
  });

  it('returns the last stop colour at t=1', () => {
    expect(sampleGradient(stops, 1).getHex()).toBe(stops[2].color.getHex());
  });

  it('returns the middle stop colour exactly at its offset', () => {
    expect(sampleGradient(stops, 0.5).getHex()).toBe(stops[1].color.getHex());
  });

  it('interpolates between the first two stops in the top half', () => {
    const quarter = sampleGradient(stops, 0.25);
    const expected = stops[0].color.clone().lerp(stops[1].color, 0.5);
    expect(quarter.getHex()).toBe(expected.getHex());
  });

  it('interpolates between the last two stops in the bottom half', () => {
    const threeQuarter = sampleGradient(stops, 0.75);
    const expected = stops[1].color.clone().lerp(stops[2].color, 0.5);
    expect(threeQuarter.getHex()).toBe(expected.getHex());
  });

  it('clamps t below 0', () => {
    expect(sampleGradient(stops, -5).getHex()).toBe(stops[0].color.getHex());
  });

  it('clamps t above 1', () => {
    expect(sampleGradient(stops, 5).getHex()).toBe(stops[2].color.getHex());
  });

  it('handles a single-stop gradient without dividing by zero', () => {
    const single = [{ offset: 0, color: stops[0].color.clone() }];
    expect(sampleGradient(single, 0.5).getHex()).toBe(stops[0].color.getHex());
  });
});

describe('gradientCss', () => {
  it('paints the authored sRGB hex, not linear values as bytes', () => {
    // The old paint wrote rgb(27, 70, 100) for this stop, which the sRGB-tagged
    // texture then decoded a second time into a navy.
    expect(gradientCss(gradientStops(), 0)).toBe('#5b8fa8');
    expect(gradientCss(gradientStops(), 0.5)).toBe(`#${PALETTE.concrete.toString(16)}`);
    expect(gradientCss(gradientStops(), 1)).toBe(`#${PALETTE.oak.toString(16)}`);
  });

  it('is a CSS colour a canvas accepts', () => {
    for (const t of [0, 0.13, 0.5, 0.77, 1]) expect(gradientCss(skyStops(), t)).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('sky and fog', () => {
  it('derives the haze from the concrete, at the documented factor', () => {
    expect(HAZE_FACTOR).toBe(0.23);
    expect(hazeColor().getHexString()).toBe('777571');
    const concrete = new THREE.Color(PALETTE.concrete);
    expect(hazeColor().r).toBeCloseTo(concrete.r * HAZE_FACTOR, 12);
  });

  it('runs the sky from the pale cool ramp overhead to a flat haze band at the horizon', () => {
    const stops = skyStops();
    expect(stops.map((s) => s.offset)).toEqual([0, 0.3, 0.44, 0.62, 1]);
    expect(stops[0].color.getHex()).toBe(PALETTE.coolRamp[2]);
    expect(stops[1].color.getHex()).toBe(PALETTE.coolRamp[1]);
    const haze = hazeColor().getHexString();
    expect(gradientCss(stops, 0.44)).toBe(`#${haze}`);
    expect(gradientCss(stops, 0.5)).toBe(`#${haze}`);
    expect(gradientCss(stops, 0.62)).toBe(`#${haze}`);
    // Below the band it darkens toward the ground, to 0.55 of the haze.
    expect(stops[4].color.r).toBeCloseTo(hazeColor().r * 0.55, 12);
  });

  it('keeps the offsets ordered, which sampleGradient relies on', () => {
    const offsets = skyStops().map((s) => s.offset);
    for (let i = 1; i < offsets.length; i += 1) expect(offsets[i]).toBeGreaterThan(offsets[i - 1]);
  });

  it('matches the fog to the horizon band as the screen will show it', () => {
    // The band arrives as a canvas byte, decoded to linear and multiplied by the
    // background intensity. A fogged far wall must land on exactly that colour.
    const band = new THREE.Color(gradientCss(skyStops(), 0.5)).multiplyScalar(SKY_INTENSITY);
    const fog = fogColor();
    for (const k of ['r', 'g', 'b']) expect(Math.abs(fog[k] - band[k])).toBeLessThanOrEqual(1 / 255);
    expect(fog.getHexString()).toBe('8b8984');
    expect(fog.r).toBeCloseTo(0.26, 2);
    expect(fog.g).toBeCloseTo(0.25, 2);
    expect(fog.b).toBeCloseTo(0.23, 2);
  });

  it('starts the fog beyond the room a visitor stands in', () => {
    expect(FOG).toEqual({ near: 20, far: 72 });
    expect(SKY_INTENSITY).toBe(1.4);
    expect(Object.isFrozen(FOG)).toBe(true);
  });

  it('returns fresh colours, so a caller cannot tint the shared haze', () => {
    hazeColor().setRGB(1, 0, 0);
    skyStops()[2].color.setRGB(1, 0, 0);
    expect(hazeColor().getHexString()).toBe('777571');
    expect(skyStops()[2].color.getHexString()).toBe('777571');
  });
});
