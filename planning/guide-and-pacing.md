# La guía visual: el bloque, el ritmo y la transición

Segunda entrega sobre el agente. Del 2026-10-12. Versión 1.4.1.

## Resultado buscado

1. Cuando la persona pregunta dónde está algo, dice que no lo encuentra o
   está perdida, el agente **no duda**: ofrece la guía visual en vez de
   explicar con un párrafo.
2. El ofrecimiento es **un botón con la estética de Aurora**, en el color del
   acento, con el mensaje adentro. No un texto sin resalte con un enlace chico
   debajo.
3. **Un solo mensaje por guía.** El texto final del modelo no aparece repetido
   abajo.
4. El botón **aparece también con la intervención en automático**, y cuando la
   guía ya se mostró su etiqueta pasa a **«Ver otra vez»**: un clic y la misma
   guía corre de nuevo desde el primer paso.
5. El **ritmo entre paso y paso se puede configurar** con valores más largos, y
   se cuenta desde que el paso quedó encuadrado: la transición entre vistas no
   se come el tiempo de lectura.
6. Las transiciones tienen **animación, también cuando se avanza a mano**.

## Prueba de aceptación (superficie del cliente)

| # | Afirmación | Resultado |
|---|---|---|
| G1 | El ofrecimiento es un botón del acento, chaflanado, con el mensaje adentro y sin el enlace viejo | verde |
| G2 | Un clic enciende la guía y la etiqueta pasa a «Ver otra vez»; el segundo clic la vuelve a correr desde el paso 0 | verde |
| G3 | En automático el bloque igual aparece, ya en «Ver otra vez», con el halo encendido | verde |
| G4 | El texto final del modelo no agrega un segundo mensaje: entra en el bloque | verde |
| G5 | Un texto final distinto se suma adentro del bloque, nunca como otro mensaje | verde |
| G6 | «dónde cargo…», «no encuentro el clip», «estoy perdido», «no sé dónde…» ofrecen guía y halo | verde |
| G7 | La pregunta de análisis («dónde se me va la plata») no queda secuestrada por la guía | verde |
| G8 | El control de ritmo ofrece 4000 · 8000 · 15000, y los tres valores viejos se migran | verde |
| G9 | El ritmo se cuenta desde que el paso quedó encuadrado | verde |
| G10 | El avance manual anima la transición, y a mitad de camino el halo está entre el origen y el destino | verde |
| G11 | El avance automático también anima | verde |
| G12 | Con la intervención apagada no aparece ningún bloque | verde |

Suite nueva: `e2e-aurora/guide.spec.ts`, doce pruebas. Más la suite completa
contra la línea base, para probar que nada se rompió.

## Fuera de alcance

- El modo suave (`navigation: soft`): marca los elementos sin mover la pantalla
  y no usa el bloque. Se dejó como estaba.
- Un botón por paso dentro del bloque: la etiqueta es una sola para toda la
  guía.
- Traducir el bloque a otros idiomas: la interfaz sigue en español rioplatense.

## Opciones al terminar la instalación

La página final del instalador muestra dos casillas marcadas por defecto:
«Agregar Aurora al escritorio» y «Abrir Aurora al finalizar».

La primera crea el acceso directo en el escritorio. La segunda inicia la versión
instalada cuando la persona termina. Cada casilla funciona por separado. El
acceso del menú Inicio y el acceso para desinstalar no cambian.

**Aceptación:** bajo Wine, la página final muestra ambas opciones. Desmarcar la
primera evita crear el acceso del escritorio. Desmarcar la segunda evita abrir
Aurora. Con ambas marcadas, el instalador crea el acceso e inicia Aurora.

## Detalle de ejecución

En `execution/guide-and-pacing.md`, con lo que se abrió y se cerró por tarea.
