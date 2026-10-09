/* U T I L / T E X T */

/**
 * Texto comparable: sin acentos y en minúsculas. Cada módulo agrega después su
 * propia regla de espacios o puntuación, que es lo que los distingue.
 *
 * @param {unknown} value
 * @param {{compat?: boolean}} [options] compat usa NFKD, que además separa las
 *   ligaduras (`fi`) como lo hace la geometría de un PDF.
 */
export function plainText(value, { compat = false } = {}){
  return String(value ?? '').normalize(compat ? 'NFKD' : 'NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
