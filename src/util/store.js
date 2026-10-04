/* ============================================================
   STORE — one JSON record in the browser's own storage
   ================================================================
   Four places in this app write a record that is NOT personal
   data: the window arrangement, the settings dialog, the agent's
   provider configuration, and the sealed rows when no platform store
   is reachable. They all wrote it the same way, and all four
   repeated the same try/catch — which is how "the layout does not
   survive" silently becomes four different bugs to find.

   This is the mechanism, once. It is deliberately the PLAIN one:
   personal data goes through the vault, which encrypts it, and the
   only reason anything still lands here is that it is layout or
   configuration. Anything that is somebody's money goes to
   `app/vault.js` instead, and the docstring there says why.
   ================================================================ */

/**
 * Write one JSON record. Private mode and a full quota are the same
 * event from the app's point of view: the value is gone until the next
 * time it is written, and nothing about it is worth an error message on
 * screen.
 *
 * @param {string} key
 * @param {any} value anything `JSON.stringify` accepts
 * @returns {boolean} whether it was written
 */
function put(key, value){
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/**
 * Read one JSON record back.
 *
 * A record written by an older version, or by a version that was
 * interrupted mid-write, is not an error the caller should have to
 * know about: the defaults are the right answer, and that is what
 * every caller would have written anyway.
 *
 * @param {string} key
 * @param {any} fallback
 * @returns {any}
 */
function get(key, fallback){
  try {
    const raw = localStorage.getItem(key);
    if(raw === null || raw === undefined) return fallback;
    const v = JSON.parse(raw);
    return v === null || v === undefined ? fallback : v;
  } catch {
    return fallback;
  }
}

export { get, put };
