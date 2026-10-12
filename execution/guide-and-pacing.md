# Ejecución — la guía visual, el ritmo y la transición

Versión 1.4.1, del 2026-10-12. La guía pasó sus 12 pruebas y la regresión no añadió fallos.

| # | Tarea | Estado | Evidencia |
|---|---|---|---|
| 1 | Investigar el flujo de señalamiento: dónde se ofrece, quién lo arranca, cómo llega el texto del modelo | cerrado | `answer.js` ofrece y arranca; `presentation.js` encolaba y arrancaba; el texto final del modelo entraba por `onText` como mensaje aparte |
| 2 | Bloque-botón con estética de Aurora, con el mensaje adentro | cerrado | `src/agent/guide-block.js`, estilos `.guide` en `console.css`; G1 |
| 3 | Un solo mensaje por guía: el texto final entra en el bloque y no repite | cerrado | absorción con umbral 0,5 en `guide-block.js`, destino del texto en `ui.js`; G4 y G5 |
| 4 | El bloque aparece también en modo automático | cerrado | `presentation.js` crea el bloque en los dos modos; G3 |
| 5 | La etiqueta pasa a «Ver otra vez» cuando la guía se mostró | cerrado | `markShown` en los tres caminos (clic, automático, determinista); G2, G3, G6 |
| 6 | Ritmo configurable más largo y migración de los valores viejos | cerrado | 4000 · 8000 · 15000, migración 2400→4000, 3600→8000, 5400→15000; G8 |
| 7 | El ritmo se cuenta desde que el paso quedó encuadrado | cerrado | `Spot.settle()` y el reloj del recorrido en `presentation.js`; G9 |
| 8 | Transición animada entre pasos, también en avance manual | cerrado | interpolación de rectángulos con `TRANS = 340 ms` en `spot.js`; G10 y G11 |
| 9 | El agente no duda: la búsqueda de lugar entra por la rama de señalamiento | cerrado | `WHERE_Q` en `answer.js` y la instrucción `GUIDANCE_INSTRUCTIONS`; G6 y G7 |
| 10 | Doce casos de prueba contra la superficie | cerrado | `e2e-aurora/guide.spec.ts`: 12 de 12 |
| 11 | Sin regresiones en la suite existente | cerrado | ver abajo |
| 12 | Dos opciones al terminar la instalación | cerrado | página final MUI; acceso creado y Aurora iniciada bajo Wine |
| 13 | Versión 1.4.1, commit e instalador verificado | cerrado | compilación, SHA, prueba bajo Wine y commit completados |

## Defectos que aparecieron al implementar

1. **El bloque no se marcaba como mostrado por su propio manejador.** El
   `markShown` del módulo escribía el atributo y el del manejador no, así que
   en modo automático la etiqueta cambiaba pero el estado visible no. Lo
   encontró G3.
2. **El umbral de repetición quedaba corto.** Con 0,6 el texto de la captura
   («Te marqué el clip…» contra «Acá: tocá el ícono del clip…») daba 0,583 y se
   agregaba igual. Con 0,5 se detecta, y un aporte nuevo —bajo ese umbral—
   sigue agregándose adentro del bloque. Lo encontraron G4 y G5.
3. **El avance manual no animaba en el mismo gesto.** `anim.at` se actualizaba
   recién en el fotograma siguiente, así que un clic en «Siguiente» se veía como
   un salto. Ahora el gesto arranca la transición. Lo encontró G10.
4. **`AV.Spot.rects` devolvía el destino en vez de lo dibujado.** La medición
   habría dado por buena una animación que no existía. Se expone lo que el halo
   está dibujando, que es lo que hace la prueba medible.

## Sin regresiones

Cuatro pruebas viejas afirmaban la forma anterior —el enlace «Señalar en
pantalla ›» dentro de `.msg__act`— y se actualizaron al bloque, porque el
cambio es el pedido:

| Prueba | Qué afirmaba | Qué afirma ahora |
|---|---|---|
| `aurora.spec.ts` 12.2 | un botón con la palabra «señal» en el texto | el bloque `.guide`, con su etiqueta |
| `chat.spec.ts` 6.2 | clic en `.msg__act button` | clic en `#log .guide` |
| `chat.spec.ts` 6.9 | clic en `.msg__act button` | clic en `#log .guide` |
| `chat.spec.ts` 6.23 | clic en `.msg__act button` | clic en `#log .guide` |
| `surface.spec.ts` A9, A10 | ritmo 5400 / default 3600 | ritmo 4000 / default 4000 y migración a 15000 |

La suite completa terminó con 349 pruebas pasadas, 55 fallidas y 40 omitidas.
La línea base tenía 56 fallos. La comparación no encontró fallos nuevos y
mostró una prueba previa corregida: `aurora.spec.ts` 7.3.

La suite del host pasó 12 pruebas y omitió 3 pruebas que requieren el paquete
instalado. La suite enfocada pasó los 12 casos G1–G12 y los dos casos de
`ledger-tools.spec.ts` que se actualizaron. La suite de Wine pasó 3 de 3 pruebas
contra el paquete 1.4.1. Los fallos restantes coinciden con la línea base.

`tsc --noEmit` aún informa un import absoluto sin resolver en la prueba
existente `e2e-aurora/attachment-privacy.spec.ts:79`. `deno check host/main.js`
y `git diff --check` pasaron.

## El instalador de 1.4.1

La página final usa dos casillas MUI, marcadas por defecto. La primera crea
`$DESKTOP\Aurora.lnk`. La segunda ejecuta el binario instalado.

La instalación interactiva bajo Wine creó el acceso directo. El registro de
arranque confirma `window=true` y origen `http://127.0.0.1:35685`.
`/healthz` devolvió `ok`. `wine-surface.spec.ts` pasó 3 de 3 pruebas contra ese
origen.

Se compiló con `deno task build:windows`. `MAKENSIS` y `NSISDIR` apuntan a la
copia local de NSIS, extraída del `.deb`; no se usó `sudo`.

- Instalador: `prod/Aurora-1.4.1-windows-x64-setup.exe`.
- SHA-256: `a84aaa9d357b601107cfac9c0a0c70bc68e6e124d42524f266d9cc0fd8c42f21`.
- `file` identifica un instalador NSIS PE32 para Windows.
- `osslsigncode` confirma que el instalador no tiene firma.
