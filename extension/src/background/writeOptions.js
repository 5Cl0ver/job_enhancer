// What the Write tab may offer (spec 041, 069 C), from the copy of the
// user's details the background keeps (background/autofillCopy.js).
//
// - `aiWriting`: the app's free AI writer is on at all (the owner's switch).
// - `smartBoost`: THIS person's Smart boost is on. The free AI writes only
//   with it on (the server refuses with "Turn on Smart boost first"), so the
//   Write tab shows the AI choice turned off, with how to turn it on, when
//   it's off. Before 069 only `aiWriting` was read: the AI choice was offered
//   with boost off, and failed.
//
// The copy is read again from the server first (the user may have just
// turned boost on or off in the app), for at most `waitMs`: a sleeping
// server never holds up the tab; the last known state is used then.

/** The Write tab's options from the held copy. */
export function writeOptionsFrom(held) {
  return { aiWriting: held?.ai_writing === true, smartBoost: held?.smart_boost === true };
}

/**
 * Refresh the copy (at most `waitMs`), then read the options from it.
 * @param {{refresh: () => Promise<unknown>, read: () => Promise<object|null|undefined>, waitMs?: number}} deps
 */
export async function freshWriteOptions({ refresh, read, waitMs = 4000 }) {
  let timer;
  await Promise.race([
    Promise.resolve()
      .then(refresh)
      .catch(() => {}),
    new Promise((r) => {
      timer = setTimeout(r, waitMs);
    }),
  ]);
  clearTimeout(timer);
  return writeOptionsFrom(await read());
}
