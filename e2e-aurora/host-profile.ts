import { readFileSync } from 'node:fs';

/* ================================================================
   EL PERFIL DEL HOST EN LA SUITE
   ------------------------------------------------------------
   `playwright.host.config.ts` arranca `deno task app` con
   `XDG_CONFIG_HOME` en un directorio temporal, así que el host que se
   mide es el instalado y su sesión no es la de nadie. Estas dos
   funciones son la única puerta a ese perfil, para que dos pruebas no
   inventen cada una su camino al mismo archivo.
   ================================================================ */

const PROFILE = '/tmp/av-host-profile';
/** Lo que el host anotó de cada inicio de sesión: state y permisos. */
export const ATTEMPTS = PROFILE + '/aurora-veil/oauth-attempt.log';
/** El registro de arranque, la misma fuente que se le pide a una persona. */
export const BOOT_LOG = PROFILE + '/aurora-veil/aurora-boot.log';

export type Attempt = { at: string; stage: string; scope: string; registration: boolean; redirect_uri: string; state: string };

/** Todos los intentos que el host anotó, en orden. */
export function attempts(){
  try {
    return readFileSync(ATTEMPTS, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as Attempt);
  } catch { return []; }
}

/** Cuántos inicios de sesión se abrieron: la marca para esperar al siguiente. */
export function openedCount(){
  return attempts().filter(entry => entry.stage === 'open').length;
}

/** El intento número `index` (0-based) que el host abrió, esperando a que exista. */
export async function attemptAt(index: number){
  const deadline = Date.now() + 20_000;
  while(Date.now() < deadline){
    const opened = attempts().filter(entry => entry.stage === 'open');
    if(opened.length > index && opened[index].state) return opened[index];
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('El host no anotó el intento ' + index + ' en ' + ATTEMPTS);
}

/** El último intento abierto. */
export function lastAttempt(){
  return attempts().filter(entry => entry.stage === 'open').pop() || null;
}
