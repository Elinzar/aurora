# Firmar el instalador, y publicar en la Microsoft Store

Investigación del 2026-10-11. Fuentes al final. Aplica a Aurora Veil 1.4.0:
un `.exe` de Deno (`deno desktop`), instalador NSIS, ventana WebView2, servidor
local en `127.0.0.1`, y una cuenta de OpenAI que la persona aporta.

## 1 · Qué es firmar el instalador

Firmar es ponerle una firma Authenticode al `.exe`. Windows muestra el nombre
del editor en el diálogo de UAC, y SmartScreen decide con esa firma si advierte
o no. Hay dos preguntas distintas y conviene no mezclarlas:

1. **¿Windows confía en el archivo?** Sí, con cualquier certificado de una
   autoridad que esté en el programa de raíces de Microsoft.
2. **¿SmartScreen advierte igual?** Sí, hasta que la reputación se junta.

### Opciones, con costo y comportamiento medido

| Opción | Costo | Disponibilidad | SmartScreen | Sirve para la Store |
|---|---|---|---|---|
| **Store con MSIX** | Gratis | Todo el mundo | Sin advertencia nunca | Sí |
| **Store con MSI/EXE** | Hay que firmar por tu cuenta | Todo el mundo | Sin advertencia al instalar desde la Store (puede aparecer UAC) | Sí |
| **Azure Artifact Signing** (antes Trusted Signing) | ~9,99 USD/mes | Organizaciones: EE. UU., Canadá, UE, Reino Unido. **Personas: sólo EE. UU. y Canadá** | Advertencia al principio; la reputación se junta con el tiempo | No |
| **Certificado OV** (DigiCert, Sectigo, GlobalSign) | 150–300 USD/año | Todo el mundo | Igual que el anterior | No |
| **Certificado EV** | 400+ USD/año | Todo el mundo | **Igual que OV desde 2024** | No |
| **Autofirmado** | Gratis | — | Bloquea la instalación a cualquiera | No |
| **Sin firma** | Gratis | — | «Windows protegió tu PC»: hay que elegir «Ejecutar de todas formas» | No |

**El EV ya no sirve para saltar SmartScreen.** Microsoft quitó ese
comportamiento en 2024. Pagar el premium de EV sólo por eso no se justifica.

**Uruguay no está en la lista de Azure Artifact Signing.** La vía práctica para
este proyecto es un **certificado OV** de una autoridad, que sí se emite en todo
el mundo.

### Lo que pide un certificado OV

- **Clave en hardware.** Desde junio de 2023, el foro CA/Browser exige que la
  clave privada de un certificado OV viva en un HSM o en un token USB. La
  mayoría de las autoridades ofrecen token o HSM en la nube.
- **Validación de identidad.** La autoridad verifica la identidad legal. Tarda
  varios días hábiles.
- **Sello de tiempo RFC 3161 con SHA-256.** Sin sello, la firma deja de valer
  cuando vence el certificado. `osslsigncode` lo hace con `-ts`.
- **Una sola identidad de firma, para siempre.** La reputación se acumula
  contra el certificado. Cambiarlo la reinicia.

### Cómo se firma desde Linux

`osslsigncode` firma PE y sella con RFC 3161:

```sh
osslsigncode sign \
  -pkcs12 codesign.p12 -readpass /ruta/al/pass.txt \
  -h sha256 -n "Aurora Agente Personal Financiero" -i "https://ejemplo.uy/" \
  -ts "http://timestamp.digicert.com" \
  -in prod/Aurora-1.4.0-windows-x64-setup.exe \
  -out prod/Aurora-1.4.0-windows-x64-setup-signed.exe
osslsigncode verify -in prod/Aurora-1.4.0-windows-x64-setup-signed.exe
```

Con token o HSM en la nube, `osslsigncode` también firma por PKCS#11. La
alternativa es `signtool` bajo Wine, que es más frágil y no aporta nada acá.

**Qué hay que firmar, además del instalador:** el ejecutable del payload
(`prod/aurora-veil-x86_64-pc-windows-msvc.exe`). La Store lo exige explícito
para la vía MSI/EXE: «el binario y **todos** sus archivos PE». El desinstalador
de NSIS es una copia del instalador y queda cubierto por esa firma.

### Qué ve la persona, en la práctica

- **Sin firma:** «Windows protegió tu PC». Tiene que elegir «Ejecutar de todas
  formas». En Windows 11, Smart App Control **bloquea** el archivo sin firmar.
- **Con OV, primera descarga:** advertencia de editor no reconocido, con el
  nombre del editor visible. Se va sola cuando el hash del archivo junta
  historial de descargas limpias: **semanas y cientos de instalaciones**.
- **Con la Store:** nunca.

## 2 · Requisitos para la Microsoft Store

### Cuenta de desarrollador

- Se abre en `https://storedeveloper.microsoft.com`. **No hay costo de
  registro** para ninguna de las dos modalidades.
- **Individual:** identificación con documento oficial y selfie, cuenta
  personal de Microsoft. Para quien publica como hobby o proyecto personal.
- **Empresa:** número DUNS (recomendado) o documentos societarios, correo de
  trabajo del dominio de la empresa, y contacto de soporte visible en la
  ficha. La revisión manual tarda 3–5 días hábiles.
- **No se puede convertir una cuenta Individual en Empresa.** Si el producto
  necesita cuenta de empresa, hay que abrirla así desde el principio.

### Las dos vías de envío

**Vía MSIX (la recomendada por Microsoft).**

- La Store **vuelve a firmar** el paquete. No hace falta certificado, ni token,
  ni HSM. Sin advertencias de SmartScreen.
- Formatos: `.msix`, `.msixbundle`, `.msixupload`. Máximo 25 GB.
- Hay que empaquetar la app como MSIX con identidad de paquete, capacidad
  `runFullTrust` (es una capacidad restringida: pide justificación y aprobación)
  y dependencia externa del tiempo de ejecución de WebView2
  (`win32dependencies:ExternalDependency Name="Microsoft.WebView2"`).
- Un MSIX no puede pedir elevación para funcionar.

**Vía MSI/EXE (la que se parece a lo que ya hay).**

- Se sube una **URL HTTPS versionada** al instalador. El archivo no puede
  cambiar después del envío, y hay que mantener la URL.
- Sólo `.msi` o `.exe`.
- **El instalador y todos sus PE tienen que estar firmados** con un
  certificado que encadene a una autoridad del programa de raíces de Microsoft.
  Autofirmado no sirve.
- **Instalación silenciosa obligatoria.** Se permite el diálogo de UAC.
- **Instalador autónomo y sin conexión.** No se acepta un stub que descargue
  piezas al ejecutarse.
- La Store no vuelve a firmar esta vía.

### Requisitos de la ficha

| Campo | Obligatorio |
|---|---|
| Al menos un idioma de ficha, con descripción (10.000 caracteres) | Sí |
| Al menos **una captura**: PNG, escritorio 1366×768 o más, hasta 50 MB | Sí |
| **Logotipo 1:1** (300×300) | Sí en la práctica: si no se sube, la Store usa el icono del paquete |
| Cuestionario de clasificación por edad (IARC) | Sí |
| Términos de licencia | Sí |
| Categoría, mercados, precio, visibilidad | Sí |
| URL de política de privacidad | Sí, si la app accede a datos personales |
| Contacto de soporte | Sí para cuentas de empresa |

Después: **Windows App Certification Kit** antes de enviar, y la certificación
tarda hasta 3 días hábiles.

### Lo que este producto tiene que resolver antes de enviar

1. **Política de privacidad obligatoria.** La política 10.5.1 dice que los
   productos Win32 y Desktop Bridge «tienen acceso inherente a información
   personal» y por eso **siempre** necesitan política de privacidad, con URL en
   Partner Center. Hoy el repo no tiene una.
2. **Datos financieros.** La política 10.5.5 permite tratar datos financieros
   **sólo si son parte de la función del producto**, y exige consentimiento
   expreso y explicarlo en la política. Leer un extracto bancario lo es; hay que
   decirlo y pedirlo.
3. **Tipo de cuenta: probablemente Empresa.** La política 10.8.3 obliga a
   cuenta de empresa cuando el producto «requiere información de cuenta
   financiera» para su función principal. Un lector de extractos está cerca de
   esa línea. La 10.14 lo repite. Es una decisión del usuario, no técnica.
4. **Cuenta de demostración para la certificación.** La política 10.3.1 pide
   credenciales de prueba en «Notas para la certificación». El revisor necesita
   una cuenta de OpenAI con saldo. La app abre sin conectar la IA —hay un botón
   para eso—, pero la función principal la necesita.
5. **El instalador deja de poder descargar WebView2.** Hoy NSIS baja el
   bootstrapper Evergreen, y eso es exactamente lo que la vía MSI/EXE prohíbe.
   Hay dos salidas: incluir el instalador **autónomo** de WebView2 (sin
   conexión, ~150 MB más), o no incluir nada y detectar —que es lo que
   `host/main.js` ya hace: sondea el tiempo de ejecución y avisa si falta—.
6. **Un MSI es más simple que el NSIS para esta vía.** `deno desktop` de esta
   máquina (Deno 2.9.7) ya emite un MSI con `-o aurora-veil.msi`, e instala por
   máquina con desinstalador. Es un archivo para firmar en vez de un `.exe` con
   payload adentro, y cumple la instalación silenciosa.
7. **Riesgo técnico sin verificar, sólo en la vía MSIX.** La ventana WebView2
   sirve la interfaz desde `http://127.0.0.1:<puerto>`. Los procesos de
   renderizado de WebView2 pueden correr dentro de un AppContainer, y Windows
   **bloquea loopback** a los procesos de AppContainer salvo excepción
   (`CheckNetIsolation LoopbackExempt`). En la app sin empaquetar funciona hoy;
   en un MSIX puede no funcionar. Antes de elegir MSIX hay que probarlo con un
   paquete de verdad. La vía MSI/EXE no tiene este riesgo: la app queda sin
   empaquetar y con confianza total.

## 3 · Alternativa gratis: winget

`microsoft/winget-pkgs` distribuye el mismo `.exe` sin cuenta, sin revisión
humana y sin costo. Requisitos del repositorio:

- Un manifiesto YAML que cumpla el esquema, con un PR por versión.
- Instalación **sin interacción**; el modo por defecto es «silencioso con
  progreso». NSIS está soportado (`InstallerType: nullsoft`, `/S`).
- URLs que lleven a sitios seguros. No se aceptan scripts como instaladores.
- Validación automática: descarga el instalador, lo ejecuta y lo desinstala en
  una máquina limpia.

No exige firma, pero sin firma la persona ve la advertencia de SmartScreen.

## 4 · Estado del proyecto, archivo por archivo (verificado en esta máquina)

**Lo que ya cumple, sin tocar nada:**

| Requisito de la Store | Estado |
|---|---|
| Instalación silenciosa | `aurora.nsi` responde a `/S` (probado bajo Wine) |
| Sin elevación ni UAC | `RequestExecutionLevel user` e `InstallDir "$LOCALAPPDATA\Programs\Aurora"`: instala por usuario |
| Desinstalación limpia (política 10.2.7) | `WriteUninstaller "$INSTDIR\Uninstall.exe"`, accesos directos con `SetShellVarContext current` |
| No pide credenciales bancarias | La persona aporta el archivo; la app no pide usuario, PIN ni tarjeta |

**Los PE que hay que firmar** (la Store los exige todos para la vía MSI/EXE):

| Archivo | Tamaño |
|---|---|
| `prod/Aurora-<versión>-windows-x64-setup.exe` | 27 MB |
| `prod/aurora-veil-x86_64-pc-windows-msvc/aurora-veil-x86_64-pc-windows-msvc.exe` (lanzador) | 301 KB |
| `prod/aurora-veil-x86_64-pc-windows-msvc/aurora-veil-x86_64-pc-windows-msvc.dll` (runtime + app) | 87 MB |
| `MicrosoftEdgeWebview2Setup.exe` (ya viene firmado por Microsoft) | — |

El desinstalador de NSIS es una copia del instalador, así que la firma del
instalador lo cubre.

**El MSI de `deno desktop` existe y funciona.** Probado en esta máquina con
Deno 2.9.7 y un hello world:

```sh
deno desktop --target x86_64-pc-windows-msvc -o prueba.msi main.ts
```

Produce un `prueba.msi` de 32 MB que `file` reconoce como «Microsoft
Installer», con autor «Deno», y además el directorio con el lanzador `.exe`
de 301 KB y la `.dll` de 80 MB. Es decir: **el MSI también trae PE adentro**, y
hay que firmarlos a ellos además del MSI.

**Lo que falta:**

1. **Sacar el descargador de WebView2 del instalador.** Hoy NSIS embebe
   `MicrosoftEdgeWebview2Setup.exe`, que baja el runtime al ejecutarse. La vía
   MSI/EXE de la Store lo prohíbe explícitamente. La app ya sondea el runtime y
   avisa si falta, así que la salida barata es no embeberlo; la salida
   conservadora es embeber el instalador autónomo (sin conexión, ~150 MB más).
2. **Política de privacidad** con URL pública.
3. **Cuenta de empresa** en Partner Center, con DUNS o documentos societarios.
4. **Cuenta de OpenAI de demostración** para las notas de certificación.
5. **Capturas** de escritorio de 1366×768 o más, y el icono 1:1 de 300×300.
6. **Verificar el loopback del WebView2** si se elige la vía MSIX (ver §2.7).

## 5 · Recomendación

Por orden de costo y de valor:

1. **Firmar con OV** (~150–300 USD/año). Es lo único que cambia lo que ve la
   persona, y es obligatorio si algún día se va por la Store con MSI/EXE.
   Firmar el instalador **y** el ejecutable del payload, siempre con la misma
   identidad, y sellar con RFC 3161.
2. **Publicar en winget.** Gratis, sin cuenta, y da el `winget install` que
   mucha gente espera. Es el mayor valor por hora de trabajo.
3. **La Store, sólo si se decide la cuenta de empresa y la política de
   privacidad.** La vía MSI es la que menos código nuevo pide; la vía MSIX da
   firma gratis y ninguna advertencia, pero primero hay que resolver el
   loopback del WebView2 y la capacidad `runFullTrust`.
4. **No comprar EV.** No cambia nada frente a OV desde 2024.

## Fuentes

- Code signing options for Windows app developers — `https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options` (actualizado 2026-08-29)
- SmartScreen reputation for Windows app developers — `https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation` (2026-05-04)
- App package requirements for MSIX app — `https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-package-requirements`
- App package requirements for MSI/EXE app — `https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/app-package-requirements`
- Create an app submission for your MSI/EXE app — `https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/create-app-submission`
- App screenshots and images for MSIX app — `https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/screenshots-and-images`
- Steps to open a Microsoft Store developer account — `https://learn.microsoft.com/en-us/windows/apps/publish/partner-center/open-a-developer-account`
- Microsoft Store Policies 7.20 — `https://learn.microsoft.com/en-us/windows/apps/publish/store-policies`
- Distribute your app and the WebView2 Runtime — `https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution`
- win32dependencies:ExternalDependency — `https://learn.microsoft.com/en-us/uwp/schemas/appxpackage/uapmanifestschema/element-win32dependencies-externaldependency`
- Azure Artifact Signing: SKU y elegibilidad — `https://learn.microsoft.com/en-us/azure/artifact-signing/how-to-change-sku` y `https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart`
- Submit your manifest to the repository (winget) — `https://learn.microsoft.com/en-us/windows/package-manager/package/repository`
- winget-pkgs Policies — `https://github.com/microsoft/winget-pkgs/blob/master/doc/Policies.md`
- Deno: distribución de apps de escritorio — `https://docs.deno.com/runtime/desktop/distribution/`
- osslsigncode — `https://manpages.debian.org/testing/osslsigncode/osslsigncode.1.en.html`
