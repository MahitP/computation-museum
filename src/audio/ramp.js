/**
 * Moves an AudioParam toward `value` on an exponential approach with time constant
 * `tau`, starting now from wherever it is.
 *
 * Cancel, pin, then target, rather than `cancelAndHoldAtTime`: Firefox has no
 * `cancelAndHoldAtTime`, and without the cancel every call would add another event
 * to the param's timeline. Pinning the current value first makes the approach start
 * from what is sounding, so a change that arrives mid-ramp (a mute pressed while the
 * bed is still ducking, a crossfade turned back halfway) bends the curve instead of
 * jumping it. `setTargetAtTime` never quite arrives, which is why everything that
 * ends in silence is paused or suspended a measured while later rather than waited on.
 *
 * A param that throws (a non-finite value, a closed context in older WebKit) is set
 * directly instead: a gain that cannot glide should still land.
 */
export function rampTo(param, value, now, tau) {
  try {
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.setTargetAtTime(value, now, tau);
  } catch {
    try { param.value = value; } catch { /* nothing more to try */ }
  }
}

/** Swallows a rejected Promise (or ignores a value that is not one). */
export function quietly(result) {
  if (result && typeof result.catch === 'function') result.catch(() => {});
  return result;
}
