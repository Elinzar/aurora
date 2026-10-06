import { defineConfig, devices } from '@playwright/test';

/**
 * Suite de paridad de motor — WebKit, en un espacio propio.
 * ------------------------------------------------------------
 * Chromium es el motor con el que corre casi toda la suite, y por eso
 * casi nada de lo que se rompe lo ve. `deno desktop` no usa Chromium:
 * laufey es **WebKitGTK**. Los dos bugs más caros de este repo —un decodificador
 * muerto por la CSP, y los `getContext('webgl2')` que devolvían null en
 * silencio— eran indistinguibles en Chromium yisdiction en WebKit.
 *
 * Y hay una razón de espacio, no sólo de motor. Probar la ventana nativa
 * sobre la sesión gráfica del usuario es usar su escritorio: nada de lo
 * que la ventana abre, toca o deja abierto es nuestro. Acá no se abre
 * ninguna ventana de usuario. WebKit corre headless (WPE), con WebGL 2.0,
 * en un proceso propio.
 *
 * El launcher vive fuera del repo (`~/.local/share/av-wk/`) porque resuelve
 * un problema de esta máquina —WebKit de Playwright pide tres librerías con
 * los nombres de Ubuntu y esto es Arch— y un repo no debería llevar la
 * lista de paquetes de la máquina de quien lo clonó. Si no existe, los tests
 * se saltean con el motivo escrito, en vez de fingir que pasaron.
 */
const LAUNCHER = `${process.env.HOME}/.local/share/av-wk/webkit-launcher.sh`;

export default defineConfig({
  testDir: 'e2e-aurora',
  testMatch: '**/engine*.spec.ts',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    ...devices['Desktop Safari'],
    locale: 'es-UY',
    timezoneId: 'America/Montevideo',
    viewport: { width: 1440, height: 900 },
    launchOptions: { executablePath: LAUNCHER },
  },
  webServer: [
    {
      command: 'node scripts/static-server.mjs 4323',
      url: 'http://localhost:4323/index.html',
      reuseExistingServer: true,
      timeout: 30_000,
    },
  ],
});
