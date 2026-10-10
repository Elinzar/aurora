# Windows release execution ledger

## Delivered

- Production environment/build path retained; an additional branch is not required. Existing development remains `master`.
- `deno task build:windows` cross-builds the production x64 launcher/runtime, bundles a Microsoft WebView2 bootstrapper and creates a per-user NSIS setup EXE with uninstall registration and Start menu shortcuts.
- Production source audit checks the allowlisted snapshot for recognizable secrets, private keys and state/fixture directories. It asserts production mode and the empty sample generator before embedding files.
- Fixed native vault key reuse after restart/update, with missing/corrupt-key protection and no plaintext fallback. Windows PowerShell explicitly initializes the WinRT credential types.
- Added `docs/windows-release.md`, `docs/storage-migrations.md` and `agent.md`; updated `docs/production.md`.

## Build evidence

Deno 2.9.7 / NSIS 3.12, Linux build host:

- Production source snapshot: **133 files**, production mode, **zero sample rows**; credential audit passed.
- Windows package cross-build passed; setup compiler emitted no warnings.
- Installer: `prod/Aurora-1.1.0-windows-x64-setup.exe`, **39,871,972 bytes**.
- SHA-256: `cc973c307c5815ddb165810e7907d337c212565f11747a9a05f14d97a3c95c22`.
- Corresponding checksum file: `prod/Aurora-1.1.0-windows-x64-setup.exe.sha256`.
- 7-Zip recognized a valid NSIS 3 Unicode/LZMA archive containing only installer plugins, the Microsoft prerequisite, launcher, runtime DLL and uninstaller. Application payload includes no root test fixtures or native personal state.
- Linux production desktop build passed. A real packaged first boot with an isolated data directory logged `txns:0`, `loaded:false`, `demo:false` and initialized WebGL and native encrypted storage.
- Development desktop rebuilt/restarted; its existing encrypted demonstration ledger restored successfully instead of being regenerated, exercising durable native key reuse.

## Refreshed installer — 2026-10-07

- Rebuilt `prod/Aurora-1.1.1-windows-x64-setup.exe` after adding model-written memory descriptions and showing them in the chat confirmation card.
- Production snapshot audit passed: 133 files, production mode, zero sample rows; credential audit passed. NSIS compilation emitted no warnings.
- Installer size: **25,732,081 bytes**. SHA-256: `3f9e00e1e7385b62ee70b7557eba00f820cfc4630c5976d423881f87219c516d`.
- `file` identified a Windows PE NSIS installer; `7z t` validated all 8 packaged files; `sha256sum -c` passed against the generated checksum file.
- This was a Linux cross-build and archive verification; no Windows machine was used for a live install test.

## Tests

- Type checks passed; native/security suite **32 passed**.
- New key tests cover cross-process-equivalent key reuse, concurrent initialization, missing/corrupt-key refusal, and unavailable-store behavior.
- New production audit test rejects fabricated API credentials and personal-state directories without printing secret values.
- Production browser tests **2 passed**: fresh production has no rows/demo button; a saved development demo is ignored in production.
- Wine lifecycle tests use an isolated prefix and a simulated pre-existing WebView2 registry entry. They verify installation/reinstallation payload hashes and that an outside-install-directory user-data sentinel survives uninstall. This does not test the absent-runtime installation path or Windows Credential Locker.

## Release limits

The installer is unsigned. A public release still needs trusted publisher signing, a hosted HTTPS distribution location, and real Windows checks for startup/rendering, native credential persistence, user sign-in, import, upgrade and absent-runtime prerequisite installation. No real Windows machine or publisher certificate was available. Nothing was uploaded/published. Updates are manual installer replacements; no auto-update feed is configured.

The current encrypted JSON records require no SQL migration for this release. Future incompatible schema/envelope/path/key changes require a versioned, validated and interruption-safe migration, described in the storage documentation. This fix cannot recover previously stranded ciphertext without its original key.

## Actualización 1.2.0 — 2026-10-10

Motivo: el instalador 1.1 no funcionó en la máquina Windows de la persona.
No hubo acceso a esa máquina. La verificación se hizo donde sí se puede: se
instaló y se ejecutó el paquete real bajo Wine, y se sondeó el runtime de
Windows de verdad, no una copia del código.

### Qué encontró la sonda

- El 1.1.1 **instala bien**: registro de desinstalación, accesos directos y
  `versions/1.1.1/{exe,dll}` con los tamaños del archivo comprimido.
- El 1.1.1 **arranca y sirve la interfaz real** en loopback. Wine la dibuja
  completa: navegación, secciones, período y «sin extracto».
- El único error del runtime es el pedido del entorno de WebView2, que
  termina en `0x80070002`: falta ese runtime. Sin ese runtime la ventana queda en
  blanco, el proceso sigue vivo sirviendo la app y **nada en pantalla explica
  por qué**. Es la única falla observable del paquete, y es silenciosa.

### Cambio en el host

- `host/main.js` sondea WebView2 en las tres vistas del registro antes de
  construir la ventana. Si falta, no construye una ventana vacía: abre el
  mismo origen en el navegador del sistema y lo dice en la consola.
- Escribe `aurora-boot.log` en el perfil de la app, con origen, si hubo
  ventana, plataforma y motivo. Es lo que la persona puede mandar cuando algo
  falle en su máquina.
- La detección se probó en el binario de Windows: con la clave de WebView2
  borrada, la app imprime `(sin ventana) — Microsoft Edge WebView2 no está
  instalado`, escribe esa línea en el perfil y sirve la interfaz igual.

### Construcción

- Deno 2.9.7 y NSIS 3.10. Esta máquina no tiene `makensis` ni `sudo`: el
  paquete `.deb` de NSIS se extrajo con 7z y `MAKENSIS`/`NSISDIR` apuntan ahí.
- `prod/Aurora-1.2.0-windows-x64-setup.exe`, **26.550.573 bytes**.
- SHA-256: `b4d86a707f4a6419ea616fae2c3d2507fa888e89d028f8ba29d3f0eb055fa2e5`.
- Contenido: 8 archivos. Plugins del instalador, el bootstrapper de WebView2,
  el lanzador (301.056 bytes), el runtime (87.120.918 bytes) y el
  desinstalador.
- `VIProductVersion` 1.2.0.0, instalación por usuario en
  `%LOCALAPPDATA%\Programs\Aurora`, payload en `versions\1.2.0`.

### Verificación ejecutada

| Comprobación | Resultado |
| --- | --- |
| `7z t` sobre el setup | 8 archivos, sin errores |
| `sha256sum -c` | coincide con el archivo `.sha256` |
| Instalación silenciosa en prefijo Wine limpio | los tres archivos, con los tamaños del archivo |
| Arranque del paquete instalado | sirve la interfaz en loopback |
| `packaged-runtime.spec.ts` contra el paquete de Windows bajo Wine | 2 de 2 |
| `packaged-runtime.spec.ts` contra el paquete Linux | 2 de 2 |
| `deno task build:prod` | paquete del sistema anfitrión, arranque real |
| `npm run audit` | sin hallazgos |
| `npm run typecheck` | limpio, salvo el error previo de `attachment-privacy.spec.ts` |
| `deno test -A tests/` | 55 pasan, **2 fallan** |

### Límites que quedan

- El instalador **no está firmado**. Windows SmartScreen puede frenarlo en la
  máquina de otra persona. Eso no se puede resolver sin un certificado.
- **No hubo máquina Windows real.** Quedan sin probar: la instalación con
  WebView2 ausente (el bootstrapper y su control de firma), el Credential
  Locker de Windows, el arranque de la ventana WebView2, la actualización
  sobre una instalación anterior y la desinstalación con datos de usuario.
- Wine no tiene WebView2 ni PowerShell, así que sondea la ruta degradada y no
  la normal.
- Las dos pruebas nativas que fallan son del motor de PDF y no del
  empaquetado: `marks only the source rows that carry an explicit sign` y
  `does not infer a currency from an unlabeled title or extract payment-slip
  rows`. Se registran como deuda aparte.

## Arreglo 1.2.1 — el navegador no se abría para entrar con ChatGPT

Síntoma del cliente: en Windows no se abría el navegador para iniciar sesión.
En Linux funcionaba.

### Causa

`openExternal` usaba `explorer <url>` en Windows. Explorer es un gestor de
archivos: para muchas direcciones llega al navegador y para otras no hace
nada. Un inicio de sesión que falla ahí no muestra ningún error. La app arma el
servidor de retorno, espera tres minutos y después informaba un desajuste de
`state`, que no era lo que había pasado.

### Arreglo

- Windows usa primero `cmd /c start "" <url>`, después
  `rundll32 url.dll,FileProtocolHandler` y deja `explorer` al final. La cadena
  se detiene en el primer comando que arranca.
- `oauth_open` devuelve si el navegador llegó a lanzarse y el host lo anota:
  `[oauth open] started=true via cmd start`.
- Un timeout deja de informarse como desajuste de `state`. Si además el
  navegador no arrancó, el mensaje trae la dirección de autorización para
  abrirla a mano. Sin eso el intento no tiene salida.
- `oauth_open` sigue aceptando sólo `https` y sólo el host de OpenAI.

### Verificación

- Prueba de los comandos contra un servidor local bajo Wine: `explorer <url>` y
  `cmd /c start "" <url>` llegan los dos. La forma elegida es la documentada.
- En el binario de Windows instalado, el clic en «Continuar con ChatGPT»
  produce `[oauth open] started=true via cmd start` y el host queda esperando el
  retorno. Era exactamente el caso que no ocurría.
- `packaged-runtime.spec.ts` tiene ahora un tercer caso que exige
  `started=true` y que el mensaje de fallo no aparezca. Pasa contra el paquete
  instalado de Windows bajo Wine y contra el paquete Linux.
- Instalación sobre una instalación anterior: `versions/1.2.0` queda intacto,
  aparece `versions/1.2.1` y el registro pasa a 1.2.1.

### Artefacto

- `prod/Aurora-1.2.1-windows-x64-setup.exe`, 26.545.084 bytes.
- SHA-256: `3b1dbc483b29bee373b896e715931d216482f76516a5058097056918b2544360`.

### Nota del instalador

El instalador se niega a instalar con la aplicación abierta, y hace bien. En
modo silencioso esa comprobación abre un cuadro de diálogo y espera sin
tiempo límite. En una instalación normal la persona lee el mensaje y cierra la
app.

## 1.2.4 — ningún proceso de consola

### El síntoma

En la computadora del cliente, al usar la aplicación aparecían ventanas de
PowerShell que se abrían un instante y se cerraban. La persona lo dijo así:
parece que le estamos haciendo algo malicioso a su computadora. Tenía razón
en desconfiar. Ninguna aplicación seria parpadea ventanas negras.

### Por qué pasaba, y por qué ocultarlo no alcanza

PowerShell es un programa de consola. En Windows, un programa de consola
lanzado desde una aplicación gráfica recibe una consola propia, y esa consola
es una ventana que aparece y se cierra. `-WindowStyle hidden` no lo evita
porque la ventana ya existe cuando PowerShell lee ese argumento. La marca que
sí lo evita es `CREATE_NO_WINDOW`, del lado de `CreateProcessW`.

Los tipos de Deno 2.9.7 no tienen la opción `windowsHide`: se acepta en
silencio y no hace nada. La versión 1.2.2 y 1.2.3 la pasaban en cada spawn, y
por eso el parpadeo siguió. Este es el hecho que más costó y el que hay que
recordar.

### La salida

No lanzar programas de consola.

- **Credenciales.** Windows sella su clave con la Data Protection API
  (`CryptProtectData` / `CryptUnprotectData` de `crypt32.dll`), llamada como
  función externa con `Deno.dlopen`. No hay proceso hijo. El archivo sellado
  queda en `configDir()/secrets/`, y lo que protege es el cifrado, no los
  permisos: Windows ignora `mode`. Reemplaza al cofre de credenciales, que se
  alcanzaba con un script de PowerShell: quien tenga una instalación anterior
  inicia sesión una vez más.
- **Sonda de WebView2.** El registro se leía con `reg.exe`, que es un programa
  de consola y parpadeaba en cada arranque. Ahora se miran las carpetas que
  Microsoft documenta para el tiempo de ejecución Evergreen
  (`%ProgramFiles(x86)%\Microsoft\EdgeWebView\Application\<versión>\`), y no se
  lanza nada.
- **Selector de archivos.** En Windows lo abría un script de PowerShell con
  WinForms. Ahora el host responde que no, y la página usa su propio
  `<input type="file">`, que abre el mismo diálogo de Windows dentro de la
  ventana que ya está en pantalla.
- Se fueron también `windowsHide` y el `--allow-ffi` que la API externa
  necesita, que se agrega en `deno.json` y en `scripts/build-production.js`.

### Un error que encontró esta verificación

La primera versión devolvía una **vista** de la memoria de Windows y después
liberaba esa memoria con `LocalFree`. Dentro del mismo proceso los bytes
sobrevivían casi siempre, así que la sonda de memoria pasaba; al escribirlos a
un disco, no. Wine lo dijo con `err:crypt:valid_protect_data unrecognized
CryptProtectData block`. La copia tiene que hacerse antes de liberar.

### Cómo se verificó

`tests/host-spawns.test.mjs` sostiene las dos reglas: el host no lanza ningún
programa de consola, y ningún proceso hijo hereda sus flujos.

El almacén real, compilado para Windows y corrido bajo Wine, en tres procesos:

1. escribe → `{"stored":true,"where":"windows"}`;
2. un proceso nuevo sondea y lee → `{"ok":true,"backend":"windows"}` y
   `valor-secreto-1234`;
3. borra → `true`, y después leer devuelve `null`.

Wine no tiene PowerShell. Que el sondeo funcione ahí es la prueba de que ya no
lo usa. Bajo Wine el tiempo de ejecución Evergreen sí está instalado (versión
155.0.4283.45, la bajó el instalador), así que la sonda de carpetas encuentra
lo que tiene que encontrar, y el registro de arranque dice
`window=true platform=windows`.

`packaged-runtime.spec.ts` da 3 de 3 contra el paquete instalado.

### Artefacto

- `prod/Aurora-1.2.4-windows-x64-setup.exe`, 26.539.302 bytes.
- SHA-256: `91686b17d4c928782d324843e7f998e3bd0e7415ca88ce3497deea6e9f82b0ee`.

### Lo que sigue sin verificar

Ninguna máquina con Windows real. Que la ventana no parpadee se deduce de no
lanzar programas de consola y de la lista de prohibidos que vigila el código;
no lo vi con mis ojos en Windows. Tampoco están verificados el cofre de
credenciales del sistema, ni SmartScreen sobre un instalador sin firma.
