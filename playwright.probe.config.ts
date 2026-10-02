import base from './playwright.aurora.config';

/**
 * Sondas de diagnóstico.
 * ---------------------------------------------------------------
 * Las `probe*.spec.ts` no afirman nada: impressions lo que decidió el
 * resolver del agente, qué midió un canvas o dónde quedó la caja de un
 * elemento. Están fuera de `npm test` a propósito —una prueba que no puede
 * fallar no es una prueba— pero son la forma más rápida de responder "¿qué
 * está mirando la app de verdad?" sin adivinar.
 *
 *     npm run probe
 */
export default {
  ...base,
  testIgnore: undefined,
  testMatch: '**/probe*.spec.ts',
};