import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/* ================================================================
   EL HOST NO ABRE CONSOLAS
   ------------------------------------------------------------
   Aurora arranca desde una ventana. En Windows, un programa de consola
   lanzado desde una aplicación gráfica recibe una consola propia, que
   aparece y se cierra. La persona que mira su computadora lee eso como un
   programa malicioso, y tiene razón en desconfiar: ningún programa serio
   parpadea ventanas negras.

   Ocultarla no alcanza. `-WindowStyle hidden` no sirve porque la ventana ya
   existe cuando PowerShell lee el argumento, y `windowsHide` no existe en
   los tipos de Deno 2.9.7: se acepta en silencio y no hace nada. La única
   forma de que un programa de consola no muestre una consola es no
   lanzarlo, así que la regla es esa, y esta prueba la sostiene.

   Los programas que sí se lanzan son de ventana propia (rundll32, explorer,
   xdg-open) o son el diálogo del sistema en Linux y macOS (zenity, kdialog,
   osascript). Ninguno crea una consola.
   ================================================================ */

const HOST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'host');

/** Programas de consola: lanzarlos muestra una ventana negra. */
const CONSOLAS = ["powershell", "cmd", "reg", "cscript", "wscript", "conhost", "tasklist", "certutil"];

function hostFiles(directory) {
  const found = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...hostFiles(full));
    else if (entry.name.endsWith(".js")) found.push(full);
  }
  return found;
}

/* Devuelve el texto del bloque de opciones de cada `new Deno.Command(…)` del
   archivo, contando paréntesis para no cortar en el primer cierre interno. */
function commandBlocks(source) {
  const blocks = [];
  for (let at = source.indexOf("new Deno.Command("); at >= 0; at = source.indexOf("new Deno.Command(", at + 1)) {
    let depth = 0, end = at;
    for (let i = source.indexOf("(", at); i < source.length; i++) {
      if (source[i] === "(") depth++;
      else if (source[i] === ")") { depth--; if (depth === 0) { end = i; break; } }
    }
    blocks.push(source.slice(at, end + 1));
  }
  return blocks;
}

test('el host no lanza ningún programa de consola', () => {
  const offenders = [];
  for (const file of hostFiles(HOST)) {
    const source = fs.readFileSync(file, "utf8");
    for (const program of CONSOLAS) {
      /* Entre comillas: es un nombre de programa que se va a ejecutar, no una
         palabra de un comentario que explica por qué no se ejecuta. */
      const quoted = new RegExp(`["'\`]${program}["'\`]`, "i");
      if (quoted.test(source)) offenders.push(path.relative(HOST, file) + " → " + program);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    "Estos archivos lanzarían un programa de consola, que abre una ventana negra en Windows:\n" +
      offenders.join("\n"),
  );
});

/* Un flujo heredado ata el proceso hijo a la consola que lo lanzó, y deja la
   llamada dependiente del shell que abrió la aplicación. */
test('ningún proceso hijo del host hereda sus flujos', () => {
  const offenders = [];
  for (const file of hostFiles(HOST)) {
    for (const block of commandBlocks(fs.readFileSync(file, "utf8"))) {
      const where = path.relative(HOST, file) + " → " + block.split("\n")[0].trim();
      if (/["']inherit["']/.test(block)) offenders.push(where + ": hereda un flujo");
      else if (!/stdin:\s*["'](null|piped)["']/.test(block)) offenders.push(where + ": no declara stdin, así que lo hereda");
    }
  }
  assert.deepEqual(offenders, [], "Estos procesos hijos heredan un flujo:\n" + offenders.join("\n"));
});
