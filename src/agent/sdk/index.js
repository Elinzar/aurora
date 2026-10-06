/* AGENT/SDK/INDEX */

/* ================================================================
   THE AGENT SDK, IN ONE PLACE
   ------------------------------------------------------------
   `window.AV.sdk` is this object, and it is the whole surface a test
   or an embedding needs. The product itself never reaches for anything
   past it.

   The tool registry, the providers, the sign-in helpers and the loop are
   all exported rather than kept private on purpose: an agent SDK whose
   tools can only be exercised through the model is an SDK nobody can
   test without a key, and an agent you cannot test is an agent you
   cannot trust with a bank statement.
   ================================================================ */

export {
  ask, available, clearMemory, config, configure, context, isBusy, load,
  memory, restore, restoreMem, status, stop
} from './agent.js';
export { BY_NAME, GROUPS, TOOLS, commitById, ingestById, inventoryOf, settingsCatalogue, tool } from './tools.js';
export { PROFILE_MEMORY_KEY, PROFILE_MEMORY_TYPES, clearProfileMemory, forgetProfileMemory, listProfileMemory, loadProfileMemory, profileMemoryPrompt, saveProfileMemory, saveProfileMemories, searchProfileMemory } from './profile-memory.js';
export { bindings, haveHost, host, hostInfo, nativeDialog, resetHostProbe } from './bridge.js';
export { ACCEPT, forgetFiles, pick, stage, staged, take } from './picker.js';
export { decoderInventory, pdfItems, pdfPng, sheetjs, workbook } from './decode.js';
export { complete, provider, responses } from './providers.js';
export {
  SCOPE_IDENTITY, SCOPE_PLAN, authorizeUrl, accountOf, decodeClaims, issuedFrom, RESOURCE,
  expiring, grantedScopes, newAttempt, pkce, planGranted, verifyIdToken
} from './oauth.js';
export { pdfToGrid, pickSheet, tabularity } from './tables.js';
export { MAPPINGS, banks, forget, history, mappingOf, remember, restoreHistory, restoreMaps } from './store.js';
export { mountConnect, runTurn, settingsMarkup, signIn, signOut, syncConnect } from './ui.js';
