import { readJSON, writeJSON } from './Storage.js';
import { TIERS } from './Quality.js';

/**
 * The visitor's display choice: Auto, or a tier they picked in the pause menu.
 *
 * Before this the menu called `quality.setTier` directly and nothing remembered
 * it. Worse, AdaptiveQuality kept its own tier index and wrote it back on its
 * next decision, so the choice was silently reverted about a second later on a
 * 60 Hz display (audit-3). A choice now pins the controller, survives a reload,
 * and 'auto' hands control back.
 *
 * Pure: storage and the three collaborators are passed in, so a test can stand
 * fakes in for all of them.
 */
export const DISPLAY_STORAGE_KEY = 'museum.display.v1';
export const AUTO = 'auto';
export const QUALITY_CHOICES = Object.freeze([AUTO, TIERS.LOW, TIERS.MEDIUM, TIERS.HIGH]);

export const isQualityChoice = (choice) => QUALITY_CHOICES.includes(choice);

/** The tier a choice pins, or null for Auto (or anything unrecognised). */
export const pinnedTierFor = (choice) => (choice !== AUTO && isQualityChoice(choice) ? choice : null);

/** The stored record, as an object, whatever is actually in storage. */
function storedRecord(storage) {
  const saved = readJSON(storage, DISPLAY_STORAGE_KEY, null);
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
}

/** The stored choice, or Auto when nothing usable is stored. */
export function readQualityChoice(storage) {
  const choice = storedRecord(storage).quality;
  return isQualityChoice(choice) ? choice : AUTO;
}

/**
 * Stores a choice. Other fields in the record are kept, so this key can grow
 * without one setting erasing another. Returns whether it was stored; blocked or
 * full storage is not an error, the choice simply lasts until reload.
 */
export function writeQualityChoice(storage, choice) {
  if (!isQualityChoice(choice)) return false;
  return writeJSON(storage, DISPLAY_STORAGE_KEY, { ...storedRecord(storage), quality: choice });
}

/**
 * Applies a choice to the running museum.
 *
 * A tier pins the controller, switches to that tier and returns to full
 * resolution: a visitor who asked for High wants High, not High at 0.75. Auto
 * unpins, then re-applies whatever the controller now holds, because unpinning
 * clamps a pin above the ceiling (High on a phone) back down to it.
 */
export function applyQualityChoice(choice, { adaptiveQuality, quality, engine }) {
  if (!isQualityChoice(choice)) return false;
  if (choice === AUTO) {
    adaptiveQuality.unpin();
    quality.setTier(adaptiveQuality.tier);
    engine.setResolutionScale(adaptiveQuality.scale);
  } else {
    adaptiveQuality.pin(choice);
    quality.setTier(choice);
    engine.setResolutionScale(1);
  }
  return true;
}
