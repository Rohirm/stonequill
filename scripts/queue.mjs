// Background saving of pictures, shared by the map export and the actor art.
// Limits memory use and concurrent uploads: one run can have dozens of roofs or token pictures.
export const SAVES_IN_FLIGHT = 4;
// Encoding a picture holds its pixels several times over, and the largest floors are about 40 million pixels each.
// With this budget only two of those are in flight, while roofs and smaller floors still go four at a time.
export const PIXELS_IN_FLIGHT = 50e6;

// After a save has failed, the next wait raises its error, so no further picture is drawn.
export function saveQueue(limit, maxPixels = Infinity) {
  const pending = new Set();
  let held = 0, failure;
  return {
    async room() {
      if (failure) throw failure.error;
      while (pending.size >= limit || held >= maxPixels) await Promise.race(pending);
    },
    add(saving, pixels = 0) {
      pending.add(saving);
      held += pixels;
      saving.then(() => { pending.delete(saving); held -= pixels; }, error => { failure ??= { error }; });
      return saving;
    },
  };
}
