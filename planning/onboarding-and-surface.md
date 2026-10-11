# Primera instalación, y el agente que ve todas las pantallas

Rama: `aurora-onboarding-surface`. Fecha: 2026-10-11.

## Resultado buscado

1. Una instalación nueva abre en una pantalla de bienvenida de Aurora, y esa
   pantalla lleva a iniciar sesión en OpenAI. Sin sesión no hay funciones de IA,
   y el producto lo dice en vez de dejar la app aparentemente completa.
2. El ajuste que dejaba la sesión con identidad solamente —sin IA— deja de
   existir. Todo inicio de sesión pide el permiso de uso del plan.
3. La página que OpenAI devuelve en el navegador deja de ser una hoja en blanco
   con una frase. Dibuja el velo de Aurora y explica el estado real del intento.
4. El agente enumera cada parte direccionable del producto —en toda vista, con
   el cajón cerrado, con los ajustes cerrados— y puede señalar cualquiera de
   ellas sin que la persona navegue primero. El catálogo se deriva del DOM, así
   que una región nueva queda señorable sin tocar el agente.
5. El apuntamiento dura más, para que dé tiempo a leer la anotación.

## Prueba de aceptación (superficie del cliente, no unitaria)

| # | Afirmación | Superficie | Resultado |
|---|---|---|---|
| A1 | Perfil nuevo: la app abre en la pantalla de bienvenida, y el botón principal inicia el inicio de sesión de OpenAI | `e2e-aurora/splash.spec.ts` | verde |
| A2 | El inicio de sesión en curso y su error se dicen en la pantalla, no en la consola | `e2e-aurora/splash.spec.ts` | verde |
| A3 | La pantalla de bienvenida no vuelve a aparecer una vez respondida, y la app sigue al cajón de carga del extracto | `e2e-aurora/splash.spec.ts` | verde |
| A4 | No existe ningún control que apague el uso de la IA, y el pedido de permisos siempre incluye el plan | `e2e-aurora/splash.spec.ts`, `agentsettings.spec.ts` | verde |
| A5 | La página de retorno que sirve el host real dibuja el velo de Aurora, el estado y el siguiente paso | `e2e-aurora/oauth-page.spec.ts` | verde |
| A6 | Cada entrada del catálogo se revela y el halo encierra una caja real | `e2e-aurora/surface.spec.ts` | verde |
| A7 | Una región inyectada en el DOM en tiempo de ejecución se ve y se señala sin cambiar código | `e2e-aurora/surface.spec.ts` | verde |
| A8 | Un objetivo en otra vista, o dentro del cajón o de los ajustes cerrados, se abre y se señala | `e2e-aurora/surface.spec.ts` | verde |
| A9 | El halo sostiene el paso el tiempo configurado, y el ritmo por defecto es más largo | `e2e-aurora/surface.spec.ts` | verde |
| A10 | El ritmo guardado por la versión anterior se mueve al nuevo default | `e2e-aurora/surface.spec.ts` | verde |
| A11 | El agente puede preguntar qué MUESTRA una región, no sólo dónde está | `e2e-aurora/surface.spec.ts` | verde |
| A12 | El paquete de Windows instalado bajo Wine sirve la pantalla de bienvenida y el apuntamiento | `e2e-aurora/wine-surface.spec.ts` | verde |

Cada afirmación se mide sobre el archivo que recibe el cliente: el host de
verdad cuando hace falta (`deno task app`), y el binario de Windows bajo Wine
para la superficie que se envía.

**Resultado de la suite.** Contra la línea base del commit anterior: 56 fallos
antes, 55 después, y **ninguna prueba que pase antes falla después** (la
diferencia de conjuntos está en `execution/onboarding-and-surface.md`). La suite
del host —las doce pruebas de bienvenida, vuelta y superficie— está entera en
verde, y las tres del paquete de Windows también.

## Fuera de alcance (y por qué)

- Completar un inicio de sesión real contra OpenAI en la suite. Necesita una
  persona frente al navegador. La suite prueba el arranque del intento, el
  pedido de permisos y el camino de error.
- OpenRouter. El pedido es que las funciones de IA de OpenAI sean obligatorias;
  el proveedor alternativo queda como estaba.
- Reescribir el renderizado del halo. Se extiende su duración y su alcance, no
  su shader.
- WebView2 bajo Wine: no existe, así que la ventana nativa no dibuja. Se mide
  el origen de loopback, que es el archivo que el cliente recibe.

## Rebanadas

1. **Bienvenida y permisos.** Pantalla de primera instalación, y el permiso de
   IA obligatorio. Es lo primero que pidió el usuario.
2. **Página de retorno.** El velo de Aurora en la página del host.
3. **Catálogo de superficie.** Un módulo que enumera lo direccionable.
4. **Alcance del apuntamiento.** Abrir, viajar, desplazar, encerrar.
5. **Duración.** Ritmo por defecto más largo, con migración del guardado.
6. **Wine.** El paquete instalado, por su propia superficie.

Cada rebanada se cerró con su prueba en verde y una captura que la persona
puede mirar. Lo que se abrió y se cerró por rebanada, con la evidencia y los
defectos que aparecieron, está en `execution/onboarding-and-surface.md`.

## Cómo se corre

```sh
# la app, y la suite de siempre
npm test
# la superficie del host instalado: bienvenida, vuelta de OpenAI y catálogo
deno task app &            # o: npx playwright test -c playwright.host.config.ts
npx playwright test -c playwright.host.config.ts
# el paquete de Windows, instalado bajo Wine
AV_PACKAGE_ORIGIN="http://127.0.0.1:<puerto>" npx playwright test -c playwright.host.config.ts e2e-aurora/wine-surface.spec.ts
```
