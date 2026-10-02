# Aurora Veil — sistema de diseño

Todo lo que la aplicación muestra sale de `src/styles/tokens.css`. Ningún
archivo más define un color: las hojas que quedan (`shell`, `views`,
`console`, `halo`, `settings`) consumen variables, y los shaders de WebGL
leen las mismas a través de `cssTok()`.

## La regla que ordena todo

**Un acento tiene agencia.** El dorado es el canal del producto: la acción
principal, la palanca, la palabra del agente y el halo son la misma señal. Todo
lo demás es tinta sobre un campo. Los colores de estado (`--pos`, `--neg`,
`--out`) son codificación de datos, nunca decoración.

> `--out` existe porque salir y perder no son el mismo hecho: un súper de
> $90k y un alquiler de $90k vacían la cuenta igual, pero el gráfico tiene que
> poder decirlo sin pintar ambos de rojo.

## Los seis slots

| Slot | Variables | Regla |
|---|---|---|
| Superficie | `--bg`, `--surface`, `--border`, `--edge` | `--border` es la línea decorativa; `--edge` es el contorno de algo operable y se mantiene con contraste medible |
| Tinta | `--fg`, `--muted` | Sólo dos pesos de texto en el producto. Nada más |
| Acento | `--accent`, `--on-accent` | Nunca se hardcodea el color del botón principal |
| Datos | `--pos`, `--neg`, `--out` | Semántica fija. Verde entró, rojo perdió, azul salió |
| Substrato | `--veil-deep`, `--veil-cool`, `--veil-warm`, `--veil-lift`, `--veil-mode` | Los lee el shader del campo |
| Geometría | `--rail`, `--gut`, `--row`, `--chamfer`, `--hair` | Escala y ritmo, no color |

## Un tema es una re-declaración completa

`[data-theme="light"]` vuelve a declarar los slots 1 a 5. No es el oscuro
invertido: el dorado al 83% de luz es invisible sobre papel, así que el acento
baja a un bronce que **igual clears 4.5:1** como texto sobre el campo donde se
apoya, y el sustrato pasa a ser papel con tinte en lugar de noche con aurora.

**Oscuro es el tema por defecto** y `auto` existe como tercera opción para
quien prefiera seguir al sistema. La razón es de identidad, no de gusto: el
producto nació como un instrumento de noche —un campo con aurora detrás del
número— y el claro se agregó después, para leerlo a la mañana y a la tarde. Un
producto que abre en claro porque el sistema está en claro no está siguiendo al
sistema: está entregando otra cosa en su primera impresión.

Un tema no se aplica por partes. `settings.apply()` escribe los cuatro
atributos, llama `readTokens()` una sola vez y después repinta campo y gráficos:
el DOM y los shaders leen las mismas variables, así que el cambio es del mismo
color en la pantalla y en el canvas o no ocurrió.

El contrasto no es una decoración del tema, es su criterio:

- Tinta de cuerpo ≥ 4.5:1 en ambos temas (`--fg` y `--muted`).
- Acento como texto ≥ 4.5:1 sobre `--bg` **y** sobre `--surface`.
- El halo, la barra del recorrido y las etiquetas del agente usan `--accent`
  sobre `--bg`, el mismo par en los dos temas.

## El acento es un slot

`[data-accent]` ofrece oro (por defecto), jade y cobalto. Cada opción
redeclara `--accent` **y** `--on-accent`, así que el botón principal, el canal
del agente y el halo nunca se contradicen sobre qué significa "color". El oro
existe como default porque a las 7am y a la medianoche no se lee igual: al 83%
de luz es una lámpara, no una tinta.

`--accent` también es la fuente del hover, por mezcla y no por un segundo
valor escrito a mano:

```css
background: color-mix(in oklch, var(--accent) 88%, var(--fg));
```

En el tema oscuro eso aclara; en el claro oscurece. Una regla, dos temas, y el
texto sobre el botón nunca baja de contraste porque `--on-accent` no cambia.

## Densidad es espaciado, nunca tipografía

`[data-density="compact"]` sólo mueve `--gut` y `--row`. Los tamaños de
display están ajustados por breakpoint: encogerlos es exactamente cómo una
vista densa termina siendo una vista chica.

## Los ajustes son parte del contrato

El diálogo no es un formulario de preferencias: es la superficie donde el
sistema se configura, y cada fila hace algo que el producto ya hace de otra
manera. Apariencia (tema, acento, densidad), agente (anotaciones al señalar,
señalar sin pedirlo), datos (descargar el CSV, borrar) y atajos.

Dos reglas para esa superficie:

1. **Nada de preferences sin efecto.** Una fila que no cambia nada visible es
   una mentira en miniatura. La densidad cambia espaciado y no tipografía; el
   acento recolorea el halo; `calm` dibuja el fotograma final de cada gráfico.
2. **El agente también puede accionarlas.** `doPref()` es la misma ruta que el
   control: quien pregunta *"pasame a modo claro"* obtiene el mismo `set_()` que
   quien hace clic, y por eso no puede haber dos verdades sobre el estilo.

## Movimiento

`[data-motion="calm"]` corta transiciones y animaciones CSS, y `CALM` en
`src/util/dom.js` hace que cada gráfico dibuje su fotograma final en vez de
reproducirse. El `prefers-reduced-motion` del sistema es un **piso**: los
ajustes pueden pedir menos movimiento, nunca más del que el sistema ya pidió.

## Tipografía

Cuatro roles, no cuatro familias:

| Rol | Pila | Dónde |
|---|---|---|
| Display | Fira Sans | Veredicto, cifras grandes, títulos |
| Interfaz | Fira Sans | Todo el texto de la interfaz |
| Numérico | Fira Sans Mono · tabular | Cada cifra del producto |
| Voz | Charter (serif) | **Sólo** la palabra del agente |

El serif es la decisión que hace que el agente se lea como una voz y no como
otro panel. Si aparece en la interfaz, sediluyó.

## Profundidad

Cuatro cosas flotan de verdad: el drawer de ingesta, el panel de ajustes, la
nota del halo y el toast. Todo lo demás usa hairline. Las sombras están en
`--shadow` y `--shadow-soft` y cambian con el tema.

## Checklist para agregar un componente

1. Si necesita un color que no existe, primeroPreguntarse si es codificación
   de datos. Si lo es, va en `--pos` / `--neg` / `--out`. Si no, probablemente
   no necesita color.
2. Consumir `var(--…)`. Cero hex, cero `oklch()` literal fuera de `tokens.css`.
3. Un acento por pantalla, como máximo dos apariciones.
4. Estados hover, focus-visible, active y disabled con foreground y background
   emparejados; el contraste nunca baja respecto del estado por defecto.
5. Objetivo táctil ≥ 44px bajo `pointer: coarse`.
6. Cerrar los ojos y preguntarse si el componente sobrevive en tema claro: si
   necesita excepciones, el problema es el token, no el componente.