/* ================================================================
   EL ICONO DE LA VENTANA
   ------------------------------------------------------------
   La barra de tareas y la lista de ventanas no leen el nombre del
   archivo. Windows pregunta por el icono de la ventana, y el icono
   de la ventana lo pone la aplicación.

   Acá se le manda por mensaje, con el .ico que viaja en el paquete.
   Se copia una vez a la carpeta de configuración porque el sistema
   pide una ruta de verdad para cargar un icono desde archivo.

   Todo es llamada a Windows: ningún programa de consola.
   ================================================================ */

import { configDir } from "./config-dir.js";
import { findWindow } from "./titlebar.js";
import { ICO_BASE64 } from "./app-icon-ico.js";

const WM_SETICON = 0x0080;
const ICON_SMALL = 0;
const ICON_BIG = 1;
const IMAGE_ICON = 1;
const LR_LOADFROMFILE = 0x0010;
const LR_DEFAULTSIZE = 0x0040;

/** @type {Deno.ForeignLibraryInterface} */
const USER32 = {
  LoadImageW: {
    parameters: ["pointer", "buffer", "u32", "i32", "i32", "u32"],
    result: "pointer",
  },
  SendMessageW: {
    parameters: ["pointer", "u32", "usize", "pointer"],
    result: "isize",
  },
  DestroyIcon: { parameters: ["pointer"], result: "i32" },
};

/** @type {any} */
let user32 = null;
function load() {
  if (!user32) user32 = Deno.dlopen("user32.dll", USER32).symbols;
  return user32;
}

/** @param {string} text @returns {Uint16Array} */
function wide(text) {
  const units = new Uint16Array(text.length + 1);
  for (let i = 0; i < text.length; i++) units[i] = text.charCodeAt(i);
  return units;
}

/**
 * Deja el icono del paquete en un archivo real y devuelve su ruta.
 *
 * @returns {string | null}
 */
function rutaDelIcono() {
  try {
    const bytes = Uint8Array.from(atob(ICO_BASE64), (c) => c.charCodeAt(0));
    const destino = `${configDir()}${Deno.build.os === "windows" ? "\\" : "/"}app-icon.ico`;
    let igual = false;
    try {
      igual = Deno.readFileSync(destino).byteLength === bytes.byteLength;
    } catch {
      igual = false;
    }
    if (!igual) Deno.writeFileSync(destino, bytes);
    return destino;
  } catch {
    return null;
  }
}

/**
 * Le pone a la ventana el icono de la aplicación.
 *
 * @param {string} title el título con el que se construyó la ventana
 * @returns {{ ok:boolean, reason?:string, size?:number }}
 */
export function setWindowIcon(title) {
  if (Deno.build.os !== "windows") return { ok: false, reason: "sólo Windows" };
  const ventana = findWindow(title);
  if (!ventana) return { ok: false, reason: "ninguna ventana lleva ese título" };
  const ruta = rutaDelIcono();
  if (!ruta) return { ok: false, reason: "no se pudo leer el .ico del paquete" };
  try {
    const api = load();
    const icono = api.LoadImageW(
      null,
      wide(ruta),
      IMAGE_ICON,
      0,
      0,
      LR_LOADFROMFILE | LR_DEFAULTSIZE,
    );
    if (!icono) return { ok: false, reason: "Windows no cargó el archivo" };
    api.SendMessageW(ventana, WM_SETICON, ICON_SMALL, icono);
    api.SendMessageW(ventana, WM_SETICON, ICON_BIG, icono);
    return { ok: true, size: 256 };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}