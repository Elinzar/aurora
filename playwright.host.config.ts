import { defineConfig } from '@playwright/test';

/**
 * La suite de la superficie que se envía.
 * ------------------------------------------------------------
 * `playwright.aurora.config.ts` corre contra `scripts/static-server.mjs`, que
 * es un navegador sin host: no hay inicio de sesión, no hay bóveda del sistema
 * y no hay página de retorno. Todo lo que depende de esas tres cosas vive acá,
 * contra `deno task app` —el mismo handler del paquete instalado— en un perfil
 * aislado, para que la suite no toque la sesión de OpenAI de la persona que la
 * corre.
 *
 * `XDG_CONFIG_HOME` apunta a un directorio temporal: la sesión, la bóveda y el
 * registro de arranque quedan ahí. Sin eso, una prueba de "primera instalación"
 * encontraría la cuenta real y no probaría nada.
 */
const PORT = 4341;
const PROFILE = '/tmp/av-host-profile';
/* El host arranca con un PATH que no tiene `xdg-open`.
   ------------------------------------------------------------
   Sin esto, probar el inicio de sesión abre el navegador de la persona que
   corre la suite —una pestaña real a auth.openai.com—, que es usar su
   escritorio para probar el producto. Con el PATH reducido, `openUrl` no
   encuentra el abridor, el intento queda igual de real (el host pide los
   permisos y anota el state) y no se abre nada. */
const HOST_BIN = '/tmp/av-host-bin';

export default defineConfig({
  testDir: 'e2e-aurora',
  testMatch: ['**/splash.spec.ts', '**/oauth-page.spec.ts', '**/surface.spec.ts', '**/wine-surface.spec.ts'],
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: 'es-UY',
    timezoneId: 'America/Montevideo',
    viewport: { width: 1440, height: 900 },
  },
  webServer: [
    {
      command: `sh -c 'mkdir -p ${HOST_BIN} && ln -sf "$(command -v deno)" ${HOST_BIN}/deno && rm -rf ${PROFILE} && PATH=${HOST_BIN} exec deno task app'`,
      url: `http://127.0.0.1:${PORT}/healthz`,
      reuseExistingServer: false,
      timeout: 90_000,
      env: {
        AV_PORT: String(PORT),
        AV_MODE: 'development',
        AV_DEMO: '0',
        XDG_CONFIG_HOME: PROFILE,
        AV_DATA_PROFILE: 'onboarding',
      },
    },
  ],
});
