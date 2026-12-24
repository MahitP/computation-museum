import { Signal } from './Signals.js';

export const TIERS = { LOW: 'low', MEDIUM: 'medium', HIGH: 'high' };

/**
 * Per-tier render settings. Tuned so `low` holds 60 fps on integrated
 * graphics by removing shadows and screen-space effects rather than by
 * reducing geometry, since the architecture is instanced and cheap.
 *
 * Every tier carries the same keys (a test pins it), so a subscriber never has
 * to guess whether a setting is absent or off. What each one drives:
 *
 *  - `pixelRatioCap`: the most device pixels per CSS pixel the tier renders. The
 *    composer used to ignore it and render at 1x on every tier (audit-3); now
 *    that the cap is real, fill cost rises with its square, so MEDIUM is 1.25
 *    (1.56x the fill of 1x on a DPR-2 screen) rather than the old 1.5 (2.25x).
 *  - `shadowsEnabled`, `shadowMapSize`, `shadowRadius`, `shadowHalfExtent`: the
 *    sun's shadow. Radius is in PCF texels; the half-extent is the follow
 *    frustum, wider on HIGH because the 2048 map can afford the texels.
 *  - `ao`: 'baked' aoMaps everywhere; 'gtao' adds the screen-space pass on HIGH.
 *    Replaces `ssao: true`, which HIGH promised and nothing ever read.
 *  - `aa`: 'fxaa' (one cheap pass after the output pass, so LOW is no longer
 *    unantialiased) or 'smaa' (before it, in linear). Replaces `smaa`.
 *  - `bloom`, `anisotropy`, `textureSize` (the boot-time paint size of
 *    procedural maps).
 *  - `spotPoolSize`: constant SpotLight count, so walking never recompiles.
 *  - `sectorDepth`: 1 shows the active sector and its neighbours; 2 also shows
 *    sectors two doorways away when the doorway is in view.
 *  - `contactShadowOpacity`: the blob under the character, stronger where there
 *    is no real shadow to carry the grounding.
 *  - `sunScale`, `ambientScale`: multipliers the light rig applies on top of
 *    each wing's preset. With no shadow map the sun reaches every surface that
 *    faces it, alcove backs and floors under the deck included, because nothing
 *    occludes it; LOW trades some of that unoccluded sun for ambient.
 *
 * Several keys are consumed by subsystems that arrive after this table (the
 * persistent light rig, the spot pool, portal visibility, the procedural
 * textures, GTAO). They are defined now so the key set is complete from the
 * start and no subscriber ever reads `undefined` for a tier.
 */
export const TIER_SETTINGS = Object.freeze({
  low: Object.freeze({
    pixelRatioCap: 1,
    shadowsEnabled: false,
    shadowMapSize: 0,
    shadowRadius: 0,
    shadowHalfExtent: 12,
    ao: 'baked',
    aa: 'fxaa',
    bloom: false,
    anisotropy: 2,
    textureSize: 256,
    spotPoolSize: 4,
    sectorDepth: 1,
    contactShadowOpacity: 0.55,
    sunScale: 0.6,
    ambientScale: 1.3,
  }),
  medium: Object.freeze({
    pixelRatioCap: 1.25,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    shadowRadius: 1.5,
    shadowHalfExtent: 12,
    ao: 'baked',
    aa: 'smaa',
    bloom: true,
    anisotropy: 8,
    textureSize: 512,
    spotPoolSize: 6,
    sectorDepth: 2,
    contactShadowOpacity: 0.3,
    sunScale: 1,
    ambientScale: 1,
  }),
  high: Object.freeze({
    pixelRatioCap: 2,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    shadowRadius: 2.0,
    shadowHalfExtent: 14,
    ao: 'gtao',
    aa: 'smaa',
    bloom: true,
    anisotropy: 8,
    textureSize: 512,
    spotPoolSize: 8,
    sectorDepth: 2,
    contactShadowOpacity: 0.3,
    sunScale: 1,
    ambientScale: 1,
  }),
});

const LAPTOP_AREA = 1440 * 900;

/**
 * The pixel ratio a tier actually renders at: the device's ratio, capped by the
 * tier, times AdaptiveQuality's resolution scale. A DPR-2 screen on MEDIUM at
 * scale 0.8 renders at min(2, 1.25) x 0.8 = 1.0.
 *
 * Pure, so the composer and the renderer cannot disagree about it: Engine
 * computes it once per size change and hands the same number to both.
 *
 * The caps were chosen for a laptop's window. What they ration is pixels filled, so a
 * smaller window (`area`, in CSS px) may be drawn sharper for the same work: on a phone,
 * LOW's cap of 1 would spend a quarter of its budget on a picture nobody can read.
 */
export function effectivePixelRatio({ dpr, cap, scale = 1, area = LAPTOP_AREA }) {
  const device = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const small = Math.max(1, Math.sqrt(LAPTOP_AREA / area));
  return Math.min(device, Math.max(cap, Math.min(2, cap * small))) * scale;
}

const VALID = new Set(Object.values(TIERS));

/**
 * Choose a *starting* tier from reported device capabilities.
 *
 * Deliberately never returns HIGH. Nothing a browser reports indicates a strong
 * GPU: `maxTextureSize` has been 16384 on essentially everything since 2015,
 * `hardwareConcurrency` counts CPU cores which say nothing about fill rate, and
 * `deviceMemory` is system RAM. The old high gate — texture >= 16384 and cores >= 8
 * and memory >= 8 — is satisfied by a thin laptop with integrated graphics, so it
 * promoted exactly the machines least able to cope.
 *
 * The signals *are* meaningful in the other direction: a texture ceiling under
 * 4096, two cores or less, or 2 GB or less genuinely means weak hardware, and
 * mobile means thermal throttling that reported specs never predict. So this
 * detects a floor and otherwise starts at MEDIUM, and `AdaptiveQuality` earns HIGH
 * from measured frame time instead of guessing at it.
 */
export function pickTier({
  maxTextureSize,
  deviceMemory,
  cores,
  isMobile = false,
  forced,
} = {}) {
  // `forced` still wins outright, so a deliberate override can reach HIGH.
  if (VALID.has(forced)) return forced;
  if (isMobile) return TIERS.LOW;

  const tex = maxTextureSize ?? 8192;
  const mem = deviceMemory ?? 8;
  const cpu = cores ?? 4;

  if (tex < 4096 || cpu <= 2 || mem <= 2) return TIERS.LOW;
  return TIERS.MEDIUM;
}

export class Quality {
  constructor(tier = TIERS.MEDIUM) {
    this._tier = VALID.has(tier) ? tier : TIERS.MEDIUM;
    this.onChange = new Signal('quality:change');
  }

  get tier() { return this._tier; }

  get settings() { return TIER_SETTINGS[this._tier]; }

  setTier(tier) {
    if (!VALID.has(tier) || tier === this._tier) return;
    this._tier = tier;
    this.onChange.emit({ tier, settings: this.settings });
  }
}

/**
 * Whether the browser is on a phone or tablet, from what it reports about itself.
 *
 * The user-agent pattern catches Android and the iPhone. It cannot catch an iPad:
 * since iPadOS 13, Safari asks for desktop sites by default and sends a Macintosh
 * user agent, so on its own an iPad reads as a Mac and gets the desktop starting
 * tier and the HIGH ceiling. What gives it away is touch. No Mac has a touch
 * screen, and an iPad reports five touch points, so a Macintosh agent reporting
 * more than one is treated as an iPad: the mobile tier floor and LOW ceiling, the
 * same as any other tablet.
 */
export const isMobileUserAgent = ({ userAgent = '', maxTouchPoints = 0 } = {}) =>
  /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)
  || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);

/** Probe the live browser/WebGL context. Not unit-tested; requires a real GL context. */
export function detectCapabilities(renderer) {
  const gl = renderer.getContext();
  return {
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    deviceMemory: navigator.deviceMemory,
    cores: navigator.hardwareConcurrency,
    isMobile: isMobileUserAgent({
      userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints,
    }),
  };
}
