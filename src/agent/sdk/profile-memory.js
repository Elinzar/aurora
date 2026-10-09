/*
 * LONG-TERM CLIENT MEMORY
 * ---------------------------------------------------------------
 * Durable preferences and learned financial patterns belong in Aurora's
 * encrypted vault, not in the chat transcript or browser localStorage.
 * Keep this memory attributable and easy to inspect or forget. The injected
 * index stays concise through per-note descriptions; the vault has no app-level
 * cap on note count, content length, index length, or search results.
 */

import { plainText } from '../../util/text.js';
import { erase as eraseVault, get as getVault, vaultStatus, write as writeVault } from '../../app/vault.js';
import { safeJsonString } from '../../util/encoding.js';

export const PROFILE_MEMORY_KEY = 'agent-memory';
export const PROFILE_MEMORY_TYPES = [
  'preference', 'feedback', 'account', 'statement_format',
  'merchant_rule', 'financial_pattern', 'analysis_style'
];

const VERSION = 1;
const MAX_TITLE = 96;
const MAX_DESCRIPTION = 128;
const CONFIDENCE = ['low','medium','high'];
const BASES = ['client_stated','correction','verified_document','repeated_observation'];
const LABELS = {
  preference:'preferencia', feedback:'corrección confirmada', account:'cuenta',
  statement_format:'formato de extracto', merchant_rule:'regla de comercio',
  financial_pattern:'patrón financiero', analysis_style:'estilo de análisis'
};

/** @type {any[]} */
let ITEMS = [];
let loaded = false;
let loadIssue = '';
/** @type {Promise<any>|null} */
let loading = null;
/** @type {Promise<void>} */
let writeTail = Promise.resolve();

function cleanText(value, limit=null, preserveFormatting=false){
  const source=String(value ?? '');
  const normalized=preserveFormatting
    ? source.replace(/\r\n?/g,'\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g,' ')
      .replace(/[ \t]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{3,}/g,'\n\n').trim()
    : source.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim();
  const cleaned=normalized
    .replace(/\b(?:UYU|USD|US\$|ARS|EUR|BRL|[$€£])\s*[-+]?\d[\d.,]*/gi,'[importe omitido]')
    .replace(/(?<!\w)[+-]?\d{1,3}(?:[.,]\d{3})*[.,]\d{2}(?!\w)/g,'[importe omitido]')
    .replace(/\b(?:\d[ -]?){8,19}\b/g,'[número omitido]');
  return limit == null ? cleaned : cleaned.slice(0,limit);
}
function normalizeKey(value){
  return plainText(cleanText(value));
}
function freshId(){
  return globalThis.crypto?.randomUUID?.() || ('mem-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2,10));
}
function normalizeItem(raw){
  if(!raw || !PROFILE_MEMORY_TYPES.includes(raw.type)) return null;
  const title=cleanText(raw.title,MAX_TITLE), content=cleanText(raw.content,null,true);
  if(!title || !content) return null;
  const confidence=CONFIDENCE.includes(raw.confidence) ? raw.confidence : 'medium';
  const evidenceCount=Math.max(1,Math.min(10000,Math.floor(Number(raw.evidenceCount)||1)));
  const basis=BASES.includes(raw.basis) ? raw.basis : 'client_stated';
  const periodsObserved=Math.max(1,Math.min(1000,Math.floor(Number(raw.periodsObserved)||1)));
  const now=new Date().toISOString();
  const updatedAt=Number.isFinite(Date.parse(raw.updatedAt)) ? new Date(raw.updatedAt).toISOString() : now;
  const createdAt=Number.isFinite(Date.parse(raw.createdAt)) ? new Date(raw.createdAt).toISOString() : updatedAt;
  const description=cleanText(raw.description,MAX_DESCRIPTION)||title;
  return { id:cleanText(raw.id,80)||freshId(), type:raw.type, title, description, content,
    confidence, evidenceCount, basis, periodsObserved, createdAt, updatedAt };
}
function resultState(){ return { ok:!loadIssue, count:ITEMS.length, reason:loadIssue || undefined }; }

/** Load from the encrypted vault. A corrupt or unknown version is preserved. */
export async function loadProfileMemory(force=false){
  if(loaded && !force) return resultState();
  if(loading) return await loading;
  loading=(async()=>{
    try {
      const stored=await getVault(PROFILE_MEMORY_KEY);
      if(!stored.ok){
        if(stored.reason && stored.reason !== 'no-existe'){
          loadIssue='No pude leer la memoria cifrada.';
          loaded=true;
          return resultState();
        }
        ITEMS=[]; loadIssue=''; loaded=true;
        return resultState();
      }
      const parsed=JSON.parse(stored.text || '');
      if(parsed?.version !== VERSION || !Array.isArray(parsed.items)){
        loadIssue='La memoria guardada tiene una versión desconocida; la conservé sin modificar.';
        loaded=true;
        return resultState();
      }
      ITEMS=parsed.items.map(normalizeItem).filter(Boolean);
      loadIssue=''; loaded=true;
      return resultState();
    } catch {
      loadIssue='No pude leer la memoria cifrada; no la voy a sobrescribir.';
      loaded=true;
      return resultState();
    } finally { loading=null; }
  })();
  return await loading;
}

async function persist(){
  const snapshot=JSON.stringify({version:VERSION,items:ITEMS});
  const task=writeTail.catch(()=>undefined).then(async()=>{
    try {
      await writeVault(PROFILE_MEMORY_KEY,snapshot);
      const check=await getVault(PROFILE_MEMORY_KEY);
      const status=await vaultStatus();
      const protectedStore=status.protected&&(status.mode==='host'||status.mode==='browser');
      return { ok:protectedStore&&check.ok&&check.text===snapshot, where:protectedStore?status.where:'sesión' };
    } catch { return { ok:false, where:'sesión' }; }
  });
  writeTail=task.then(()=>undefined,()=>undefined);
  return await task;
}

function sortedItems(){
  return ITEMS.slice().sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt));
}

/** Complete title/description index automatically inserted into each model
 * system prompt. Descriptions provide the per-item summary; full content is
 * retrieved through search when the task needs it. */
export function profileMemoryIndexPrompt(){
  if(!ITEMS.length) return 'Aún no hay recuerdos duraderos guardados.';
  const lines=[];
  for(const item of sortedItems()){
    const line='- {"tipo":'+safeJsonString(item.type)+',"título":'+safeJsonString(item.title)+',"descripción":'+safeJsonString(item.description)+'}';
    lines.push(line);
  }
  return lines.join('\n');
}

export async function listProfileMemory(){
  const state=await loadProfileMemory();
  return state.ok ? {ok:true,count:ITEMS.length,items:sortedItems()} : {...state,items:[]};
}

function tokens(value){
  return normalizeKey(value).split(/[^a-z0-9]+/).filter(token=>token.length>1);
}
export async function searchProfileMemory(query='', type=''){
  const state=await loadProfileMemory();
  if(!state.ok) return {...state,items:[]};
  const words=[...new Set(tokens(query))];
  const ranked=ITEMS.filter(item=>!type||item.type===type).map(item=>{
    const title=normalizeKey(item.title), description=normalizeKey(item.description), content=normalizeKey(item.content);
    const score=words.reduce((total,word)=>total+(title.includes(word)?3:description.includes(word)?2:content.includes(word)?1:0),0);
    return {item,score};
  }).filter(entry=>!words.length||entry.score>0)
    .sort((a,b)=>b.score-a.score||Date.parse(b.item.updatedAt)-Date.parse(a.item.updatedAt))
    .map(entry=>entry.item);
  return {ok:true,count:ranked.length,items:ranked};
}

async function reloadBeforeWrite(){
  await writeTail.catch(()=>undefined);
  return await loadProfileMemory(true);
}
function writeResult(persisted){
  return persisted.ok
    ? {ok:true,persisted:true,where:persisted.where}
    : {ok:true,persisted:false,where:persisted.where,
      reason_es:'El recuerdo sirve durante esta sesión, pero no pude guardarlo en la bóveda para futuras sesiones.'};
}

function validateMemoryInput(input){
  const basis=BASES.includes(input?.basis) ? input.basis : '';
  const evidenceCount=Math.max(1,Math.floor(Number(input?.evidenceCount)||1));
  const periodsObserved=Math.max(1,Math.floor(Number(input?.periodsObserved)||1));
  if(input?.type==='statement_format' && basis!=='verified_document')
    return {ok:false,reason_es:'Un perfil de extracto requiere una importación completa validada.'};
  if(input?.type==='financial_pattern' && basis==='repeated_observation' && (evidenceCount<3||periodsObserved<2))
    return {ok:false,reason_es:'Un patrón inferido requiere al menos tres observaciones en dos períodos.'};
  if(input?.type==='financial_pattern' && !['client_stated','repeated_observation'].includes(basis))
    return {ok:false,reason_es:'Un patrón financiero debe ser explícito o estar respaldado por observaciones repetidas.'};
  if(input?.type==='merchant_rule' && basis==='repeated_observation' && evidenceCount<3)
    return {ok:false,reason_es:'Una regla inferida de comercio requiere al menos tres observaciones.'};
  if(input?.type==='merchant_rule' && !['client_stated','correction','repeated_observation'].includes(basis))
    return {ok:false,reason_es:'Una regla de comercio requiere una corrección/preferencia explícita o evidencia repetida.'};
  const now=new Date().toISOString();
  const item=normalizeItem({...input,basis,evidenceCount,periodsObserved,
    id:cleanText(input?.id,80)||freshId(),createdAt:now,updatedAt:now});
  return item ? {ok:true,item} : {ok:false,reason_es:'Necesito tipo, título y contenido para guardar el recuerdo.'};
}

/** Add or update several durable memories with one atomic vault write.
 * @returns {Promise<any>} */
export async function saveProfileMemories(inputs){
  if(!Array.isArray(inputs)||!inputs.length)
    return {ok:false,reason_es:'Indicá al menos un recuerdo para guardar.'};
  const state=await reloadBeforeWrite();
  if(!state.ok) return {ok:false,reason_es:state.reason||'No pude leer la memoria anterior; no la sobrescribí.'};
  const prepared=[];
  for(let index=0;index<inputs.length;index++){
    const requestedId=cleanText(inputs[index]?.id,80);
    if(requestedId&&!ITEMS.some(item=>item.id===requestedId))
      return {ok:false,reason_es:'No encontré ese recuerdo para actualizar.',item_index:index};
    const validated=validateMemoryInput(inputs[index]);
    if(!validated.ok) return {...validated,item_index:index};
    prepared.push(validated.item);
  }

  // Stage the complete upsert first so a bad item never leaves partial memory.
  let next=ITEMS.slice();
  const results=[];
  for(const item of prepared){
    const key=normalizeKey(item.title);
    const indexById=item.id ? next.findIndex(old=>old.id===item.id) : -1;
    const index=indexById>=0 ? indexById : next.findIndex(old=>old.type===item.type&&normalizeKey(old.title)===key);
    if(index>=0){
      const old=next[index];
      item.id=old.id; item.createdAt=old.createdAt;
      item.evidenceCount=Math.max(old.evidenceCount,item.evidenceCount);
      item.periodsObserved=Math.max(old.periodsObserved,item.periodsObserved);
      next[index]=item;
    } else next.unshift(item);
    results.push({id:item.id,updated:index>=0,title:item.title,description:item.description,type:item.type});
  }
  ITEMS=next;
  return {...writeResult(await persist()),saved:true,savedCount:results.length,items:results,count:ITEMS.length};
}

/** Add or update one durable client preference, rule, account, or pattern. */
export async function saveProfileMemory(input){
  const result=await saveProfileMemories([input]);
  if(!result.ok) return result;
  return {...result,id:result.items[0]?.id,updated:result.items[0]?.updated};
}

/** Remove matching memories. The caller should require an explicit request. */
export async function forgetProfileMemory({id='',query=''}={}){
  const state=await reloadBeforeWrite();
  if(!state.ok) return {ok:false,reason_es:state.reason||'No pude leer la memoria.'};
  const needle=normalizeKey(query);
  const before=ITEMS.length;
  ITEMS=ITEMS.filter(item=>{
    if(id&&item.id===id) return false;
    if(!id&&needle&&(normalizeKey(item.title).includes(needle)||normalizeKey(item.content).includes(needle))) return false;
    return true;
  });
  const removed=before-ITEMS.length;
  if(!removed) return {ok:true,removed:0,count:ITEMS.length};
  return {...writeResult(await persist()),removed,count:ITEMS.length};
}

export async function clearProfileMemory(){
  await writeTail.catch(()=>undefined);
  try {
    await eraseVault(PROFILE_MEMORY_KEY);
    ITEMS=[]; loadIssue=''; loaded=true;
    const check=await getVault(PROFILE_MEMORY_KEY);
    return {ok:!check.ok||!check.text,cleared:!check.ok||!check.text,
      reason_es:check.ok?'No pude confirmar que la memoria se haya borrado.':undefined};
  } catch { return {ok:false,cleared:false,reason_es:'No pude borrar la memoria de la bóveda.'}; }
}

if(typeof window!=='undefined') window.addEventListener('av:data-cleared',()=>{
  ITEMS=[]; loaded=false; loadIssue=''; loading=null;
});
