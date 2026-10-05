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
export { bindings, haveHost, host, hostInfo, nativeDialog, resetHostProbe } from './bridge.js';
export { ACCEPT, forgetFiles, pick, stage, staged, take } from './picker.js';
/* `inventory` is aliased on the way out because, next to twenty other
 * exports, a bare `inventory` does not say whose it is: it reports which
 * vendored decoders are MISSING, which is the only thing that decides
 * whether a file can be opened at all. */
export {
  inventory as ocrInventory, ocr, ocrCapability, ocrWarm, pdfItems, pdfPng, sheetjs, workbook
} from './decode.js';
/* The pipeline itself, exposed so a test can OCR a bare image without
 * going through a PDF, and so the model registry and the dictionary are
 * assertable rather than assumed. */
export {
  alphabet as ocrAlphabet, classifyCrop as ocrClassify, decodeImage,
  detectBoxes as ocrDetect, pixelsOf as ocrPixels, read as readOcrPages,
  recogniseCrop as ocrRecognise
} from './rapidocr.js';
export { chat, complete, provider, responses } from './providers.js';
export { fetchModels, label, normalise, search, testConnection } from './openrouter.js';
export {
  SCOPE_IDENTITY, SCOPE_PLAN, authorizeUrl, accountOf, decodeClaims, issuedFrom, RESOURCE,
  exchange, expiring, grantedScopes, newAttempt, pkce, planGranted, refresh, verifyIdToken
} from './oauth.js';
export { ocrToGrid, pdfToGrid, pickSheet, tabularity } from './tables.js';
export { MAPPINGS, banks, forget, history, mappingOf, remember, restoreHistory, restoreMaps } from './store.js';
export { mountConnect, runTurn, settingsMarkup, signIn, signOut, syncConnect } from './ui.js';
