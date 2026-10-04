# Cómo probar el TACTO del halo

Aurora Veil · 2026-11-08

El halo es la función que más se parece a una firma. Si el agente dice una
cosa y el halo señala otra, o el halo tarda medio segundo en aparecer, o el
anillo tiembla mientras un gráfico se dibuja, la confianza que el usuario le
otorga al resto del producto se cae de golpe. Y por eso es justo lo que **no**
se puede verificar con una aserción.

Este documento separa las dos cosas: lo que la suite ya mide —con números— y
lo que sólo una mano puede juzgar. La primera parte no se repite: no hace
falta. La segunda es un protocolo.

---

## 1 · Lo que YA está medido (no lo repitas)

`e2e-aurora/aurora.spec.ts`, sección **10.1**, sobre catorce lugares:

`'señalamé el veredicto'` · `la palanca` · `el flujo diario` · `el reparto` ·
`la concentración` · `lo que cambió` · `la nota de honestidad` ·
`la carga fija` · `la lista de cargos` · `la densidad` · `los filtros` ·
`el registro` · `el agente` · `el período`

sobre cada uno de los catorce, la suite afirma:

| Afirmación | Cómo |
|---|---|
| La anotación existe y no está degenerada | ≥ 40 × 20 px |
| La anotación no se sale de la ventana | ±1 px en los cuatro bordes |
| La anotación **no pisa lo que señala** | intersección ≤ 4 px² con cada objetivo del paso |
| El halo está vivo | `Spot.live` |
| El tour tiene los pasos correctos | `Spot.steps` / `Spot.index` |

Más, en el resto de la suite: `Spot.start`, `Spot.stop` y `Spot.sync` se
ejercitan (25 referencias a `Spot.live`), el pinpoint se reconstruye **una vez
por paso** y el bucle de animación sólo lo reposiciona — un bug que la suite
detectó como `element was detached from the DOM` cuando `paint()` reconstruía
el pin 60 veces por segundo.

Y una propiedad que se ve en el código y conviene saber: con **Anotaciones →
apagado** en Ajustes (`P.notes`), el halo sigue encerrando y sólo queda el
marco. Con el sistema en movimiento reducido (`CALM`), el halo existe pero sin
la onda de brillo. Son dos respuestas distintas a "no moleste", y
deben sentirse distintas.

---

## 2 · Lo que SÓLO se puede juzgar con la mano

Nueve cosas. Cada una con qué hacer, qué mirar, y **qué cuenta como falla**.

Antes de empezar: `deno task desktop` y el binario empaquetado — no el navegador de
desarrollo. El motor de la ventana es WebKitGTK y el de desarrollo es Chromium;
el halo es un shader, y un shader que se ve bien en uno no se ve igual en el otro.
La diferencia ya costó un bug: la app entera funcionaba en Chromium y la ventana
nativa parpadeaba 153 veces en 22 segundos.

---

### 2.1 · LATENCIA — cuánto tarda en llegar

**Qué hacer.** Escribí una pregunta que el agente ya sabe responder sin
herramientas. Ajustes → Comportamiento → activá **Señalar sin pedirlo**, para
que el halo aparezca sin que tengas que apretar un botón (si no, el clic al
botón se come el tiempo que estamos midiendo).

**Qué mirar.** El tiempo entre que terminás de escribir y que el anillo se
dibuja.

| | |
|---|---|
| Pasa | < 250 ms hasta que se ve la forma del anillo |
| Aceptable | 250–450 ms |
| **Falla** | > 450 ms, o el anillo aparece sólo cuando la respuesta ya terminó de escribirse |

**Por qué 450.** Es el umbral de perception antes de que un sistema se sienta
"pensando". Bajo 120 ms puede leerse como un glitch antes que como una
respuesta.

---

### 2.2 · PERSECUCIÓN — el halo siguiendo al scroll

**Qué hacer.** Señalá algo que esté **abajo**, cerca del final de una pantalla
larga. El agente hace scroll para llegar. Mientras scrolleás con la rueda,
con el trackpad, y con la barra, mirá el anillo.

**Qué mirar.** Tres cosas, en orden de importancia:

1. **Retraso**: el anillo debería ir pegado al elemento. Si se queda atrás
   medio segundo, se siente como un objeto roto.
2. **Temblor**: si al detenerse el scroll el anillo *salta* a su posición
   final, hay un doble Layout: uno durante el scroll y otro después. Eso es un
   bug, no una sensación.
3. **Cambio de tamaño**: si el elemento cambia de tamaño mientras lo
   señalás, el anillo debería seguirlo sin parpadear.

| | |
|---|---|
| Pasa | Sigue el elemento sin retraso perceptible y se asienta sin saltar |
| **Falla** | Se queda atrás, salta al final, o parpadea cuando el elemento cambia de tamaño |

---

### 2.3 · LA ONDA — ¿se lee como energía o como ruido?

**Qué mirar.** El brillo que circula por el perímetro. Es lo que distingue "el
agente me está mostrando esto" de "hay un borde naranja acá".

| | |
|---|---|
| Pasa | Percibís que algo está *vivo*, sin que te llame la atención |
| Aceptable | No lo notás si no lo buscás, pero lo notás si mirás |
| **Falla** | Te distrae del texto que estás leyendo, o parpadea a una frecuencia que el ojo percibe como error |

Con **movimiento reducido** (`prefers-reduced-motion` del sistema, o el
ajuste): el halo tiene que seguir siendo claramente localizable. Un halo sin
animación que no se ve es peor que no tener halo.

---

### 2.4 · CONTRASTE DEL BORDE — sobre oscuro y sobre claro

**Qué hacer.** Señalá un elemento en **cada** tema: Ajustes → Tema → Oscuro,
luego Claro. Buscá los tres casos difíciles: un elemento sobre el campo oscuro
(`#veil`), uno sobre una tarjeta elevada, y uno en el borde de la ventana.

| | |
|---|---|
| Pasa | El anillo se distingue del fondo en los dos temas |
| **Falla** | En claro se ve más débil que en oscuro — es el caso habitual, porque un acento claro sobre papel tiene menos contraste |

---

### 2.5 · AMBIGÜEDAD — dos regiones cerca

**Qué hacer.** Buscá dos cosas que estén cerca en pantalla y preguntá por una
con una palabra que pueda ser las dos. Por ejemplo, en Órbita, la lista de
cargos recurrentes y el total de la carga fija están uno al lado del otro;
"la carga fija" y "los cargos" son frases casi iguales.

**Qué mirar.** Que el halo encerré **exactamente** una región, y que sea la
que el nombre describe.

| | |
|---|---|
| Pasa | Un solo anillo, sobre lo que pediste |
| Aceptable | Un solo anillo, pero tenés que leer el texto de la anotación para confirmarlo |
| **Falla** | Dos anillos, o ninguno, o el que no es |

Este caso sólo aparece con la mano, porque la suite siempre pregunta por el
nombre exacto de la región.

---

### 2.6 · INTERRUPCIÓN — hacer otra cosa mientras señala

**Qué hacer.** Con el halo vivo:

1. Hacé scroll hasta arriba del todo y hacé que el elemento se vaya de pantalla.
2. Escribí una pregunta nueva.
3. Hacé clic adentro del halo.
4. Presioná ‹ o › mientras el paso todavía está apareciendo.
5. Presioná Escape dos veces seguidas, rápido.

**Qué mirar.** Que no queden restos: ni un anillo sin anotación, ni una
anotación sin anillo, ni un chip con el número del paso anterior.

| | |
|---|---|
| Pasa | Cada una de las cinco cosas resuelve en un estado limpio |
| **Falla** | Queda un anillo huérfano, o la anotación queda pegada |

La quinta es la que más bugs ha dado: `Escape` tiene que cerrar y además
devolver el foco al campo de la conversación, no al `<body>`.

---

### 2.7 · LOS BOTONES ‹ › — ¿se pueden apretar sin apuntar?

**Qué mirar.** El paso de tour tiene ‹ › y cerrar. Medí con la regla: **el
destino tiene que medir al menos 44 × 44 px**, y el área sensible tiene que
ser más grande que el dibujo.

| | |
|---|---|
| Pasa | Los apretás mirando a otro lado |
| **Falla** | Tenés que apuntar, o el botón se siente "pegado" cuando lo apretás |

También mirá los **estados**: hover, presionado y focus. El contraste del texto
del botón no puede BAJAR en hover — si el hover pone el texto más gris, es un
defecto, no un refinamiento.

---

### 2.8 · FATIGA — después de cinco señales seguidas

**Qué hacer.** Preguntale cinco cosas que el agente señale, una después de
otra, sin cerrar nada entre medio.

**Qué mirar.** Si el halo sigue siendo un **evento** o si se volvió un borde
permanente. Cuando todo está encerrado, nada está encerrado.

| | |
|---|---|
| Pasa | La quinta señal todavía se siente como algo que pasó |
| **Falla** | El ojo deja de registrar el halo como señal |

Si pasa: el halo tiene que cerrarse solo cuando termina el turno de
explicación, o al menos perder intensidad.

---

### 2.9 · LA UNICA COSA QUE FALLA Y NO SE ARREGLA

**El punto de entrada.** Señalá algo desde **otra pantalla** sin pedirle al
agente que cambie de vista. Preguntá "señalamé los anillos" estando en Órbita.

El agente debería viajar solo. Si tenés que decir "andá a Pulso y señalá los
anillos", la promesa de "el agente conoce la pantalla entera" es falsa.

---

## 3 · El guion de cinco minutos

Si sólo hacés una cosa, hacé esta. Cubre 2.1, 2.2, 2.5, 2.6 y 2.9.

1. `deno task desktop`. Activá **Señalar sin pedirlo**.
2. Escribí **"¿en qué gasté más?"**. Cronometrá hasta que veas el anillo.
   *(2.1)*
3. Scrolleá para arriba y para abajo sin tocar nada. *(2.2)*
4. Sin cerrar nada, escribí **"señalamé los anillos"**. Tiene que viajar a Pulso
   solo y encerrar un anillo, no dos. *(2.5, 2.9)*
5. Antes de que termine de explicarse, apretá Escape dos veces rápido. *(2.6)*
6. Volvé a preguntar lo mismo. Si ahora se siente distinto, el estado quedó
   limpio.

---

## 4 · Qué se puede automatizar después

Si alguno de los nueve falla, casi todos tienen una aserción posible. Lo que
hoy **no** tiene ninguna, y sería lo más valioso agregar:

- **latencia**: `performance.now()` antes de `Spot.start` y el primer frame
  con `Spot.live`, medido en la ventana real. Hoy la suite espera 750 ms, o sea
  que demuestra que el halo *llega*, no que llega *pronto*.
- **persecución**: scrollear con `mouse.wheel` en pasos y comparar la posición
  del anillo contra la del elemento en cada paso. Un retraso de más de un frame
  es un bug detectable sin una mano.
- **contraste del anillo**: leer el framebuffer del canvas del halo en los dos
  temas y medir la diferencia contra el fondo, como se mide ya en la sección
  4.7 del trend chart.

Esos tres convertirían la mitad de este documento en suite. El resto — la onda,
la fatiga, los botones — es sentido, y para eso hace falta una mano.
