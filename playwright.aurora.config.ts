import { defineConfig } from '@playwright/test';

/**
 * Suite funcional de Aurora Veil — la app modular (index.html + src/).
 *
 * A diferencia de la suite de paridad (que compara dos apps pixel a pixel),
 * esta no mira capturas: acciona la app como una persona. Cada test recorre
 * un camino real —navegar, filtrar, arrastrar la palanca, preguntarle al
 * agente, dejar que te señale algo— y falla si el número que aparece está
 * roto, si un gráfico no pintó nada o si la anotación tapa lo que señala.
 *
 * Un solo servidor estático, un solo browser, workers=1: el agente y el halo
 * son máquinas de estado con tiempo, y el orden tiene que ser determinista.
 */
export default defineConfig({
  testDir: 'e2e-aurora',
  /* Los `probe*.spec.ts` no afirman nada: son sondas que imprimen qué decidió
     el resolver, qué midió un canvas o dónde quedó una caja. Sirven para
     diagnosticar, no para dar verde, y por eso quedan fuera de `npm test`. */
  testIgnore: '**/probe*.spec.ts',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    locale: 'es-UY',
    timezoneId: 'America/Montevideo',
    viewport: { width: 1440, height: 900 },
  },
  webServer: [
    {
      command: 'node scripts/static-server.mjs 4321',
      url: 'http://localhost:4321/index.html',
      reuseExistingServer: true,
      timeout: 30_000,
    },
  ],
});
