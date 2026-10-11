import { loadMode, DEMO_ENABLED } from './mode.js';
import { beginConversation, dismissWelcome, welcome } from '../agent/chat-history.js';
import { answer } from '../agent/answer.js';
import { config as sdkConfig } from '../agent/sdk/agent.js';
import { drop as dropChatFiles, list as attached, detach as detachAttachments, acceptSync as syncAccepted, wire as wireAttach } from '../agent/sdk/attach.js';
import { forgetThread, isWorking, stopTurn, mountConnect, restoreThread, runTurn as sdkRun, wireSettingsAgent } from '../agent/sdk/ui.js';
import { restoreHistory, restoreMaps } from '../agent/sdk/store.js';
import { restoreMem } from '../agent/sdk/agent.js';
import { VIEWS, logEl, push, say } from '../agent/places.js';
import { ingestStaged } from './files.js';
import { stage as stageFile } from '../agent/sdk/picker.js';
import { log } from '../util/log.js';
import { closeIntake, intakeOpen, openIntake, renderIntake, syncCur, syncPeriod, toast } from './intake.js';
import { go } from './nav.js';
import * as GEOM from './console.js';
import { redrawAll } from './redraw.js';
import { extend, toggle as toggleSettings, wireSettings } from './settings.js';
import { SPLASH, splashState, wireSplash } from './splash.js';
import { DENS, bucketDates, densityIndex, drawDens } from '../charts/density.js';
import { drawFlow, getFlowHover, setFlowHover } from '../charts/flow.js';
import { drawRings, getRingHover, ringAt, setRingHover } from '../charts/rings.js';
import { demoExtract } from '../data/demo.js';
import { TX, reindex } from '../data/state.js';
import { esc, set } from '../dom/writer.js';
import { CAP, DF_L, day0, daySpan, isoDay, moneyC, n0 } from '../format.js';
import { Veil } from '../gl/veil.js';
import { Spot } from '../spot/spot.js';
import { $, $$, clamp } from '../util/dom.js';
import { get, migrateLegacy, vaultStatus, write } from './vault.js';
import { AN, INS, leverSync } from '../views/pulso.js';
import { FILT, drillTo, openDrill, renderRegistro } from '../views/registro.js';
import { windowRange } from '../data/analytics.js';
/* APP/WIRE */









/** Whether a model is connected. The submit handler asks this instead of
 *  importing the SDK's internals: the route is a product decision, and it
 *  lives where the input is. */
function sdkConnected(){ return !!sdkConfig().provider; }





/* These two are exported because the agent's set_range and set_currency tools
   call them. The button calls them too: a setting the agent applies by a
   different route than the button is two settings, and the one that silently
   drifts is the one nobody tests. */
function resetDateBrush(){
  DENS.from = DENS.to = DENS.drag = null;
  FILT.from = FILT.to = FILT.fromDate = FILT.toDate = null;
}
function setRange(days){
  if(!TX.loaded){ toast('Cargá un extracto primero.'); return { ok:false, reason:'no-extract' }; }
  const raw = String(days).trim().toLowerCase();
  if(['all','todo','historial'].includes(raw)){
    if(!TX.txns.length) return {ok:false,reason:'empty-ledger'};
    const first = TX.txns.reduce((min,row)=>row.date<min?row.date:min,TX.txns[0].date);
    return setDateRange(isoDay(first),isoDay(TX.today),'all');
  }
  const aliases = { '1y':365, '1 año':365, '1 ano':365, '3y':1095, '3 años':1095, '3 anos':1095 };
  const d = aliases[raw] || +raw;
  if([7, 30, 90, 150, 365, 1095].indexOf(d) < 0){ return { ok:false, reason:'unknown-range', days:days }; }
  TX.days = d; TX.range = null; TX.rangePreset = String(d);
  resetDateBrush(); syncPeriod(); go(TX.view, {from:'period-change'});
  return { ok:true, days:TX.days, from:isoDay(windowRange(d,TX.today).from), to:isoDay(TX.today) };
}
function dateValue(value){
  if(value instanceof Date && isFinite(value.getTime())) return day0(value);
  const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value||''));
  if(!match) return null;
  const date=new Date(+match[1],+match[2]-1,+match[3]);
  return date.getFullYear()===+match[1]&&date.getMonth()===+match[2]-1&&date.getDate()===+match[3]?date:null;
}
function setDateRange(fromValue,toValue,preset='custom'){
  if(!TX.loaded){toast('Cargá un extracto primero.');return {ok:false,reason:'no-extract'};}
  const from=dateValue(fromValue),to=dateValue(toValue);
  if(!from||!to||from>to) return {ok:false,reason:'bad-date-range',reason_es:'Elegí fechas válidas y asegurate de que la fecha inicial no sea posterior a la final.'};
  if(to>TX.today) return {ok:false,reason:'future-date',reason_es:'La fecha final no puede ser posterior a hoy.'};
  TX.range={from,to};TX.rangePreset=preset==='all'?'all':'custom';TX.days=daySpan(from,to)+1;
  resetDateBrush();syncPeriod();go(TX.view,{from:'period-change'});
  return {ok:true,days:TX.days,from:isoDay(from),to:isoDay(to),preset:TX.rangePreset};
}
function setCurrency(cur){
  if(!TX.loaded){ toast('Cargá un extracto primero.'); return { ok:false, reason:'no-extract' }; }
  if(TX.currencies.indexOf(cur) < 0){
    toast('Tu extracto no tiene movimientos en ' + cur + '.');
    return { ok:false, reason:'missing-currency', cur:cur, available:TX.currencies.slice() };
  }
  if(cur === TX.cur) return { ok:true, cur:cur, unchanged:true,
    reason_es: 'Ya estabas en ' + cur + '. No cambió nada, y no es un error: si esperabas un cambio, decime a qué moneda cambiar.' };
  TX.cur = cur; syncCur(); go(TX.view);
  return { ok:true, cur:TX.cur };
}
function wire(){
  $$('.rail__btn[data-nav]').forEach(b => b.addEventListener('click', () => go(b.dataset.nav)));
  $('#seg-period').addEventListener('click', e => {
    const b = e.target.closest('button[data-days]'); if(!b) return;
    setRange(b.dataset.days);
  });
  $('#btn-period-custom').addEventListener('click', () => {
    const dialog=$('#period-dialog'), period=windowRange(TX.days,TX.today,TX.range);
    $('#period-from').value=isoDay(period.from);$('#period-to').value=isoDay(period.to);
    $('#period-from').max=isoDay(TX.today);$('#period-to').max=isoDay(TX.today);
    $('#period-error').textContent='';
    dialog.showModal();
  });
  $('#period-form').addEventListener('submit', e => {
    e.preventDefault();
    const result=setDateRange($('#period-from').value,$('#period-to').value);
    if(result.ok) $('#period-dialog').close();
    else $('#period-error').textContent=result.reason_es||'No pude aplicar ese período.';
  });
  /* Bind each quick choice directly. It applies the same range used by the
     toolbar and closes as soon as the range has been accepted. */
  $$('#period-dialog [data-period-preset]').forEach(button => {
    button.addEventListener('click', () => {
      const result=setRange(button.dataset.periodPreset);
      if(result.ok) $('#period-dialog').close();
      else $('#period-error').textContent=result.reason_es||'No pude aplicar ese período.';
    });
  });
  $('#period-close').addEventListener('click',()=>$('#period-dialog').close());
  $('#period-cancel').addEventListener('click',()=>$('#period-dialog').close());
  $('#seg-cur').addEventListener('click', e => {
    const b = e.target.closest('button[data-cur]'); if(!b) return;
    setCurrency(b.dataset.cur);
  });
  $('#btn-console').addEventListener('click', () => toggleConsole());
  /* "Empezar de nuevo" wipes the transcript in BOTH places — the loop's
     memory and the log on screen — because a cleared conversation that is
     still on screen is the thing that makes an agent look like it forgot
     on purpose. */
  const newChat = $('#btn-clear-console');
  if(newChat) newChat.addEventListener('click', () => { forgetThread(); $('#ask-in').focus(); });
  const intakeFile = /** @type {HTMLInputElement} */ ($('#file'));
intakeFile.multiple = true;
intakeFile.addEventListener('change', e => {
  /* Copy the File objects before resetting the input; its FileList is live. */
  const files = Array.from(intakeFile.files || []);
  intakeFile.value = '';
  if(!files.length) return;
  log('file-picker', 'intake selected count=' + files.length +
    ' route=' + (sdkConnected() ? 'chat' : 'local'));
  closeIntake();
  toggleConsole(true);
  if(!sdkConnected()){
    /* Choosing files inside “Tu extracto” is already an import request. Keep
       the extra confirmation for chat attachments and window drops, where a
       file can be staged while the person is still composing. */
    $('#agent-state').textContent = 'leyendo';
    $('#agent-dot').dataset.busy = 'true';
    GEOM.busy('Leyendo el extracto');
    void (async()=>{
      let importedOne = false;
      try {
        for(const file of files){
          let staged;
          log('file-ingest', 'intake stage start bytes=' + (file.size || 0));
          try { staged = stageFile(file.name, new Uint8Array(await file.arrayBuffer())); }
          catch(error) {
            log('file-ingest', 'intake stage threw error=' + (error && error.name || 'Error'));
            staged = {ok:false,reason_es:'No pude abrir ' + file.name + '.'};
          }
          if(!staged?.ok){
            log('file-ingest', 'intake stage refused reason=' + (staged?.reason || 'unknown'));
            const message=staged?.reason_es||('No pude leer ' + file.name + '.');
            toast(message); push('msg--sys','Sistema',esc(message));
            continue;
          }
          log('file-ingest', 'intake staged kind=' + staged.kind + ' bytes=' + staged.size);
          const result=await ingestStaged(staged.file_id,file.name);
          log('file-ingest', 'intake result ok=' + !!result.ok + ' reason=' + (result.reason || 'none'));
          if(result.ok) importedOne=true;
        }
      } finally {
        $('#agent-state').textContent = 'esperando';
        $('#agent-dot').dataset.busy = 'false';
        GEOM.busy('');
      }
    })();
    return;
  }
  /* With ChatGPT connected, the intake uses the same attachment submission
     as the chat drop zone so Vision can read images and scanned pages. */
    void dropChatFiles(files);
  });
  const drop = $('#umbral-drop');
  drop.addEventListener('click', () => $('#file').click());
  drop.addEventListener('keydown', e => {
    /* A focused child button produces its own bubbling click on activation. */
    if(e.target.closest('button')) return;
    if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); intakeFile.click(); }
  });
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.dataset.over = 'true'; Veil.energy(1); }));
  ['dragleave', 'dragend'].forEach(ev => drop.addEventListener(ev, () => { drop.dataset.over = 'false'; Veil.energy(0); }));
  drop.addEventListener('drop', e => {
    e.preventDefault(); drop.dataset.over = 'false'; Veil.energy(0);
    const files = e.dataTransfer && e.dataTransfer.files;
    if(!files || !files.length) return;
    /* A statement dropped on the instrument is still a question for the
       agent. Sending it through the chat staging path preserves the agent's
       read and confirmation flow instead of importing rows behind the
       person's back. */
    toggleConsole(true);
    void dropChatFiles(files);
  });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => {
    if(e.defaultPrevented) return;
    e.preventDefault();
    const files=e.dataTransfer?.files;
    if(!files?.length) return;
    toggleConsole(true);
    void dropChatFiles(files);
  });
  $('#btn-demo')?.addEventListener('click', () => {
    TX.txns = demoExtract(); TX.loaded = true; TX.source = 'extracto de demostración'; TX.demo = true;
    reindex(); save(); closeIntake(); renderIntake(); go('pulso');
    toast(n0(TX.txns.length) + ' movimientos de demostración cargados.');
    setTimeout(() => say('Cargué <b>' + n0(TX.txns.length) + '</b> movimientos ficticios, generados con semilla fija: sirven para ver la herramienta, no dicen nada sobre vos. Decime <em>"¿en qué gasté más?"</em>.'), 420);
  });
  window.addEventListener('keydown', e => { if(e.key === 'Escape' && intakeOpen && !Spot.live) closeIntake(); });
  $('#btn-extracto').addEventListener('click', () => intakeOpen ? closeIntake() : openIntake());
  $('#intake-close').addEventListener('click', closeIntake);
  $('#intake-scrim').addEventListener('click', closeIntake);
  $('#btn-open-read').addEventListener('click', () => { closeIntake(); go('pulso', { top:true }); });
  $('#btn-replace').addEventListener('click', () => { TX.loaded = false; renderIntake(); });
  $('#reading-order').addEventListener('click', e => {
    const b = e.target.closest('[data-goto]'); if(!b) return;
    const home = { 'pulso-stage':'pulso', 'pulso-rings':'pulso', 'orbita-fixed':'orbita', 'reg-tbl':'registro' }[b.dataset.goto];
    if(home && home !== TX.view) go(home);
    setTimeout(() => { const t = document.getElementById(b.dataset.goto); if(t) Spot.reveal(t.id); }, 90);
  });
  $('#lever-range').addEventListener('input', leverSync);
  $('#pulso-drivers').addEventListener('click', e => {
    const b = e.target.closest('[data-drill]'); if(!b) return;
    drillTo(b.dataset.drill);
  });
  $('#ins-list').addEventListener('click', e => {
    const b = e.target.closest('[data-ins]'); if(!b) return;
    const o = INS[+b.dataset.ins]; if(!o) return;
    if(o.view && o.view !== TX.view) go(o.view);
    if(!Spot.start(o)) toast('No encontré ese elemento en esta vista.');
  });
  const fc = $('#stage-pulso');
  fc.addEventListener('pointermove', e => {
    if(!AN) return;
    const r = fc.getBoundingClientRect(), n = AN.byDay.length;
    const step = (r.width - 12) / n;
    const i = clamp(Math.floor((e.clientX - r.left - 6) / step), 0, n - 1);
    if(i !== getFlowHover()){ setFlowHover(i); drawFlow(AN); }
    const d = AN.byDay[i], pin = $('#pulso-pin');
    set(pin, '<div><span>Día</span><span>' + CAP(DF_L.format(d.date)) + '</span></div>' +
      '<div><span>Entradas</span><span>' + (d.inc ? moneyC(d.inc, AN.cur) : '—') + '</span></div>' +
      '<div><span>Salidas</span><span>' + (d.out ? moneyC(d.out, AN.cur) : '—') + '</span></div>' +
      '<div><span>Media 7 d</span><span>' + moneyC(AN.mean[i], AN.cur) + '</span></div>');
    pin.dataset.on = 'true';
    pin.style.left = clamp(6 + (i + 0.5) * step, 86, r.width - 86) + 'px';
    pin.style.top = '40px';
  });
  fc.addEventListener('pointerleave', () => { setFlowHover(-1); $('#pulso-pin').dataset.on = 'false'; if(AN) drawFlow(AN); });
  const rc = $('#stage-rings');
  rc.addEventListener('pointermove', e => {
    if(!AN) return;
    const r = rc.getBoundingClientRect();
    const hit = ringAt(AN, r, e.clientX - r.left, e.clientY - r.top);
    /* The gaps are not a choice. Keep the last real ring selected while the
       pointer crosses them, so the readout does not blink back to its base. */
    if(hit >= 0 && hit !== getRingHover()){ setRingHover(hit); drawRings(AN); }
    rc.style.cursor = hit >= 0 ? 'pointer' : 'default';
  });
  rc.addEventListener('pointerleave', () => {
    if(getRingHover() !== -1){ setRingHover(-1); drawRings(AN); }
  });
  rc.addEventListener('click', e => {
    if(!AN) return;
    const r = rc.getBoundingClientRect();
    const hit = ringAt(AN, r, e.clientX - r.left, e.clientY - r.top);
    if(hit >= 0 && AN.cats[hit]) drillTo(AN.cats[hit].cat);
  });
  $('#pulso-rings-facts').addEventListener('click', e => {
    const b = e.target.closest('[data-go]');
    if(b) go(b.dataset.go);
  });
  const dc = $('#stage-dens');
  const dIdx = e => densityIndex(e.clientX,dc.getBoundingClientRect());
  dc.addEventListener('pointerdown', e => { dc.setPointerCapture(e.pointerId); DENS.drag = dIdx(e); DENS.from = DENS.to = DENS.drag; drawDens(); });
  dc.addEventListener('pointermove', e => {
    if(DENS.drag == null) return;
    const i = dIdx(e);
    DENS.from = Math.min(DENS.drag, i); DENS.to = Math.max(DENS.drag, i);
    drawDens();
  });
  dc.addEventListener('pointerup', () => {
    if(DENS.drag == null) return;
    if(DENS.from === DENS.to){ DENS.from = DENS.to = null; }
    /* DENS dibujaba el rango y FILT filtraba la tabla: son dos objetos y el
       brush sólo escribía en el primero, así que la selección se veía pero no
       acotaba nada. FILT es la única fuente de verdad de la tabla. */
    FILT.from = DENS.from; FILT.to = DENS.to;
    const selected=bucketDates(DENS.from,DENS.to);
    FILT.fromDate=selected?.from||null;FILT.toDate=selected?.to||null;
    DENS.drag = null; drawDens(); renderRegistro();
  });
  $('#f-q').addEventListener('input', e => { FILT.q = e.target.value; renderRegistro(); });
  $('#f-cat').addEventListener('change', e => { FILT.cat = e.target.value; renderRegistro(); });
  $('#f-acct').addEventListener('change', e => { FILT.acct = e.target.value; renderRegistro(); });
  $('#f-clear').addEventListener('click', () => {
    FILT.q = ''; FILT.cat = ''; FILT.acct = ''; FILT.from = FILT.to = null;
    FILT.fromDate = FILT.toDate = null;
    DENS.from = DENS.to = null;
    $('#f-q').value = ''; $('#reg-drill').hidden = true; renderRegistro();
  });
  $('#reg-rows').addEventListener('click', e => {
    const b = e.target.closest('[data-tx]'); if(!b) return;
    const p = b.dataset.tx.split('|');
    openDrill(p[1]);
    $('#main').scrollTo({ top: $('#reg-drill').offsetTop - 20, behavior:'smooth' });
    Spot.start({ targets:['reg-drill'], label:'Detalle · ' + p[1], mode:'single' });
  });
  $('#reg-drill').addEventListener('click', e => { if(e.target.closest('#drill-close')) { $('#reg-drill').hidden = true; } });
  $('#ask-send').addEventListener('click', event => { if(isWorking()){ event.preventDefault(); stopTurn(); } });
  window.addEventListener('keydown', event => { if(event.key === 'Escape' && !document.hidden && document.hasFocus() && isWorking()){ event.preventDefault(); stopTurn(); } }, true);
  let offlineImportConfirmed = '';
  $('#ask').addEventListener('submit', e => {
    e.preventDefault();
    if(isWorking()) return;
    const box0 = $('#ask-in');
    const typed = box0.value.trim();
    const files = attached();
    if(!typed && !files.length) return;

    /* Without a model there is a deterministic reader, but it still writes
       rows. Keep the staged chips in place until the person approves the
       exact set of files in the visible confirmation. */
    const fileSet = files.map(f => f.file_id).join('|');
    if(!sdkConnected() && files.length && offlineImportConfirmed !== fileSet){
      offlineImportConfirmed = '';
      const names = files.map(f => esc(f.name)).join('<br>');
      const confirm = push('msg--sys', 'Confirmación',
        esc('No hay un modelo conectado. Aurora puede leer y cargar estos archivos en tus movimientos, después de validarlos:') +
        '<div class="confirm-preview">' + names + '</div>' +
        '<div class="msg__act"><button class="link link--acc" type="button" data-offline-import-yes>Sí, cargar</button>' +
        '<button class="link" type="button" data-offline-import-no>No, dejarlos adjuntos</button></div>');
      confirm.querySelector('[data-offline-import-yes]').addEventListener('click', () => {
        confirm.remove();
        offlineImportConfirmed = fileSet;
        $('#ask').requestSubmit();
      });
      confirm.querySelector('[data-offline-import-no]').addEventListener('click', () => confirm.remove());
      return;
    }
    offlineImportConfirmed = '';

    /* Never invent a request to process files through the agent. */
    const connected = sdkConnected();
    let said = typed;
    if(!said&&files.length){
      if(connected)said='Voy a leer lo que adjuntaste.';
      else if(files.length===1)said='Voy a procesar este archivo con la importación local.';
      else said='Voy a procesar estos archivos con la importación local.';
    }
    box0.value = '';
    grow(box0);
    if(isWorking()) return;
    beginConversation();
    push('msg--u', 'Tu', (typed ? esc(typed) : '') + (files.length
      ? '<div class="msg__files">' + files.map(f => esc(f.name)).join(' · ') + '</div>'
      : ''));
    if(!typed&&said) push('msg--sys', 'Aurora', esc(said));
    /* Descriptores, nunca bytes: el modelo recibe el id y lee el archivo con
       sus propias herramientas. Un extracto pegado en la conversación queda
       en lo que el proveedor guarde. */
    const normalizedTyped = typed.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const explicitNoImport = /\b(?:no\s+(?:(?:lo|la|los|las)\s+)?(?:cargues|importes|guardes|agregues)|sin\s+(?:cargar|importar|guardar|agregar)|solo\s+(?:lee|revisa|resume)|unicamente\s+(?:lee|revisa|resume))\b/i.test(normalizedTyped);
    const attachmentAuthorization = {
      fileIds:files.map(file => file.file_id),
      allowImport:files.length > 0 && !explicitNoImport,
      explicitNoImport,
      requireConfirmation:/\b(?:mostra|pedi|espera|solicita)[^.!?]{0,40}\bconfirmacion\b/i.test(normalizedTyped)
    };
    const attachmentManifest = files.length
      ? `\n\n<adjuntos>\n${files.map((file, index) => `${index + 1}. ${file.name} · file_id ${file.file_id} · ${file.kind || 'archivo'}`).join('\n')}\n</adjuntos>\nLeé cada adjunto con inspect_ledger, kind file y su file_id, una página o una hoja por vez.${explicitNoImport ? ' La persona pidió no cargarlos: leelos y no llames a import_statement.' : ''}`
      : '';
    let outbound = typed + attachmentManifest;
    if(!typed){
      outbound=files.length
        ? `La persona adjuntó ${files.length===1?'un archivo financiero':'archivos financieros'} sin una pregunta.${attachmentManifest}`
        : 'La persona no escribió una pregunta. Pídele que indique qué necesita.';
    }
    log('chat-submit', 'files=' + files.length + ' has_text=' + !!typed +
      ' provider=' + (connected ? 'chatgpt' : 'local'));
    /* Keep staged bytes for the local import route after removing the chips. */
    detachAttachments();
    logEl.scrollTop = logEl.scrollHeight;
    $('#agent-state').textContent = 'leyendo';
    $('#agent-dot').dataset.busy = 'true';
    /* Two agents, one input. Without a connected provider this is the
       deterministic one that has always been here: it reads the same
       numbers off the same functions and needs no key, no network and no
       consent. Connecting a model replaces the route, it does not add a
       second place to ask.
       One exception, and it is not an exception: a file needs the
       decoders, and the decoders are the app's own. With no model
       connected an attachment goes down the same chain a drop on the
       window goes down — profile, validate, rows — because that path
       needs no intelligence at all. */
    if(!connected && files.length){
      setTimeout(async () => {
        let importedOne = false;
        for(const f of files){
          const got = await ingestStaged(f.file_id, f.name);
          if(got.ok) importedOne = true;
          if(!got.ok && got.reason_es) toast(got.reason_es);
        }
        $('#agent-state').textContent = 'esperando';
        $('#agent-dot').dataset.busy = 'false';
        GEOM.busy('');
      }, 40);
      return;
    }
    if(connected){
      /* No `GEOM.busy('')` here: `runTurn` owns the pill while the turn is
         alive and clears it when the answer is in. Clearing 40ms after the
         question — which is all this timeout is — wiped the caption of a
         folded agent in the middle of the work it was describing. */
    const displayText=(typed || said) + (files.length ? '\nAdjuntos: ' + files.map(file=>file.name).join(' · ') : '');
    void sdkRun(outbound, { displayText, attachmentAuthorization });
      return;
    }
    setTimeout(() => { answer(outbound); $('#agent-state').textContent = 'esperando'; $('#agent-dot').dataset.busy = 'false'; GEOM.busy(''); }, 240);
  });
  ['#spot-next', '#spot-stop'].forEach(s => $(s).setAttribute('type', 'button'));
  /* The composer is a textarea, so it grows with the question instead of
     scrolling one line sideways — and Enter sends while Shift+Enter breaks
     the line, which is what every other chat on earth does and what makes a
     multi-line question writable at all. `min-height` and `height` are both
     set because a textarea cannot be auto-sized from its content alone. */
  const askIn = $('#ask-in');
  $('#ask-box').addEventListener('click', e => {
    if(e.target.closest('button') || e.target === askIn) return;
    askIn.focus();
  });
  askIn.addEventListener('input', () => { grow(askIn); if(askIn.value.trim()) dismissWelcome(); });
  askIn.addEventListener('keydown', e => {
    if(e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    $('#ask').dispatchEvent(new Event('submit', { cancelable:true }));
  });
  grow(askIn);
  wireAttach();
  syncAccepted();
  GEOM.wire();
  /* `--console` is the width the whole instrument is laid out against, so a
     dragged edge that does not redraw leaves every panel drawn for the old
     column — the concentration disc squeezes instead of growing, and the
     donut's readout is positioned against a box it no longer fits in. One
     coalesced redraw per frame of the gesture, not one per pointer event. */
  document.addEventListener('av:geom', () => { redrawAll(); syncConsoleState(); });

  window.addEventListener('pointermove', e => Veil.pointer(e.clientX, e.clientY), { passive:true });
  window.addEventListener('keydown', e => {
    if((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k'){ e.preventDefault(); openConsole(); $('#ask-in').focus(); }
    if((e.metaKey || e.ctrlKey) && e.key === ','){ e.preventDefault(); toggleSettings(); }
  });
  window.addEventListener('resize', () => setTimeout(redrawAll, 60));
  set($('#ask-sug'), ['¿En qué gasté más?', '¿Cuánto gasté?', '¿Cuándo entra mi sueldo?', '¿Qué suscripciones suben?', '¿En qué moneda estoy?', 'Señalamé la palanca']
    .map(q => '<button type="button" data-sug="' + esc(q) + '">' + esc(q) + '</button>').join(''));
  $('#ask-sug').addEventListener('click', e => {
    const b = e.target.closest('[data-sug]'); if(!b) return;
    $('#ask-in').value = b.dataset.sug;
    grow($('#ask-in'));
    $('#ask').dispatchEvent(new Event('submit', { cancelable:true }));
  });
}

/**
 * Size the composer to its own text.
 *
 * `scrollHeight` is the content box at its natural height, so collapsing to
 * it first and then re-expanding is what makes a shrinking edit shrink the
 * box back down — measuring without the collapse leaves it stuck at the
 * tallest it has ever been.
 */
function grow(el){
  if(!el) return;
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + 'px';
  /* One line or more, and the composer moves its icons with it: centred on
     a single line, dropped to the last line once the question wraps. The
     stylesheet cannot know this — a textarea reports its height, not its
     line count — so the number that decides it is measured here. */
  const box = $('#ask-box');
  if(box) box.dataset.multiline = el.scrollHeight > 32 ? 'true' : 'false';
}
function openConsole(){ $('#shell').dataset.console = 'open'; $('#btn-console').setAttribute('aria-pressed', 'true'); }
/* At the overlay width the agent is a drawer, not a column, and the app opens
   on the instrument — the same reason the intake stopped being a screen. Left
   to open by itself it covers half a tablet: measured at 820×1180, 400 of the
   820 pixels, sitting exactly on top of the concentration disc, and the pointer
   landed on the agent's own log instead of the ring. Asking the agent a
   question still opens it; booting does not. */
function openConsoleIfDocked(){
  const overlay = window.matchMedia && window.matchMedia('(max-width: 980px)').matches;
  if(overlay) syncConsoleState();
  else openConsole();
}
function toggleConsole(force){
  const s = $('#shell');
  const open = force === undefined ? s.dataset.console !== 'open' : force;
  s.dataset.console = open ? 'open' : 'closed';
  $('#btn-console').setAttribute('aria-pressed', String(open));
  setTimeout(redrawAll, 300);
}
/* Below 980 the console is an overlay, so the state that reaches the button has
   to be the state that is on screen, not the one the markup shipped with: it
   starts out of the way there, and the toggle says so instead of claiming the
   panel is open over the content. Watched because crossing the breakpoint
   changes the truth without anything being pressed. */
function syncConsoleState(){
  const btn = $('#btn-console'), s = $('#shell');
  if(!btn || !s) return;
  const overlay = window.matchMedia('(max-width: 980px)').matches;
  const open = overlay ? s.dataset.console === 'open' : s.dataset.console !== 'closed';
  btn.setAttribute('aria-pressed', String(open));
  btn.title = open ? 'Ocultar el agente' : 'Mostrar el agente';
}
/** Where you were, and which reading. Tiny, and it changes on every click.
 *
 *  Returns the write. A function that persists and says nothing about when
 *  it did forces every caller to guess — the vault test slept 400ms and
 *  failed on a loaded machine, which is an alarm that cries wolf in the
 *  only direction nobody looks at. */
function savePrefs(){
  return write('view', JSON.stringify({ view: TX.view, cur: TX.cur, days: TX.days }));
}
/** The rows. Big, and it changes only when the data does.
 *
 *  These are two records and not one because `go()` persists the view, and
 *  with a single record every navigation re-encrypted six hundred kilobytes of
 *  somebody's bank statement. Worse, it made deletion impossible: "Borrar"
 *  erases the extract and then navigates, and that navigation wrote the record
 *  straight back — an empty one, but a record the user had just asked to have
 *  gone, and a record that would be a full one the moment the two steps
 *  swapped places. */
function save(){
  return write('extract', JSON.stringify({
    source: TX.source, demo: TX.demo,
    txns: TX.txns.map(t => [Math.floor(t.date.getTime()), t.desc, t.cat, t.acct, t.cur, t.amt, { balance:t.balance, originalCurrency:t.originalCurrency, originalAmount:t.originalAmount, sourceRow:t.sourceRow, sourceRefs:t.sourceRefs, sourceRef:t.sourceRef, sourceOccurrence:t.sourceOccurrence, notes:t.notes, counterparty:t.counterparty }])
  }));
}
async function restore(){
  /* The view comes first and is independent: it is true even with no extract. */
  try {
    const pv = await get('view');
    if(pv.ok && pv.text){
      const v = JSON.parse(pv.text);
      TX.view = VIEWS.indexOf(v.view) >= 0 ? v.view : 'pulso';
      TX.cur = v.cur || 'UYU';
      TX.days = [7, 30, 90, 150].indexOf(v.days) >= 0 ? v.days : 30;
    }
  } catch { /* corrupt or absent: the defaults below are fine */ }
  const r = await get('extract');
  if(!r.ok || !r.text) return false;
  let d = null;
  try { d = JSON.parse(r.text); } catch { return false; /* corrupt or absent */ }
  if(!d || !d.txns || !d.txns.length) return false;
  TX.txns = d.txns.map(a => ({ date: day0(new Date(a[0])), desc: String(a[1]), cat: String(a[2]), acct: String(a[3]), cur: a[4], amt: +a[5], balance:a[6]?.balance ?? null, originalCurrency:a[6]?.originalCurrency ?? null, originalAmount:a[6]?.originalAmount ?? null, sourceRow:a[6]?.sourceRow ?? null, sourceRefs:a[6]?.sourceRefs || [], sourceRef:a[6]?.sourceRef, sourceOccurrence:a[6]?.sourceOccurrence, notes:String(a[6]?.notes || ''), counterparty:String(a[6]?.counterparty || '') }))
    .filter(t => !isNaN(t.amt) && t.date.getTime() > 0);
  if(!TX.txns.length) return false;
  TX.loaded = true; TX.source = d.source || 'sesión anterior'; TX.demo = !!d.demo;
  reindex();
  log('ingest', 'restaurado de la bóveda · rows=' + TX.txns.length + ' · ' + TX.source);
  return true;
}
async function init(){
  await loadMode();
  wireSettings();
  wireSplash();
  /* The agent's own settings group registers itself as an extension of the
     dialog, and its connect block goes into the composer. Both are inert
     until somebody connects a model. */
  extend(wireSettingsAgent());
  mountConnect();
  syncPeriod(); syncCur();
  wire();
  /* La puerta de primera instalación. No espera a nadie: la app se termina de
     cargar detrás, y cuando la persona conecta la cuenta (o decide seguir sin
     la IA) lo que encuentra es la app ya armada — el cajón del extracto
     incluido. */
  void SPLASH.boot();
  /* The panel's geometry comes back before anything measures it: a restored
     width that arrives after the first paint is a layout jump on every boot,
     and the charts are sized from the column they sit next to. */
  GEOM.load();
  syncConsoleState();
  /* Crossing into or out of the overlay range changes what the button means,
     and nothing is pressed to make that happen. */
  if(window.matchMedia){
    const mq = window.matchMedia('(max-width: 980px)');
    const onChange = () => { syncConsoleState(); setTimeout(redrawAll, 60); };
    if(mq.addEventListener) mq.addEventListener('change', onChange);
    else if(mq.addListener) mq.addListener(onChange);
  }

  /* ---- the vault, and everything that lives in it ----
     Async, and it has to finish before the first render: whether the app opens
     on your extract or on the sample, and whether the agent greets you or picks
     up a conversation in progress, are both questions about what was restored.
     Deciding them before the restore landed is how an app forgets out loud. */
  const status = await vaultStatus();
  log('vault', status.protected
    ? 'registros cifrados · ' + status.where
    : 'SIN CIFRAR · ' + status.where + ' · ' + (status.reason || ''));
  if(status.mode !== 'host'){
    const moved = await migrateLegacy();
    if(moved.removed.length) log('vault', 'migrados de texto plano: ' + moved.migrated.join(', '));
  }
  await restoreMaps();
  await restoreHistory();
  await restore();
  syncCur();
  if(!DEMO_ENABLED && TX.demo){ TX.txns = []; TX.loaded = false; TX.demo = false; TX.source = ''; reindex(); }
  /* The conversation comes back with the window. It is restored BEFORE the
     greeting below, because the greeting is only true on a first run — an
     agent that reloads and then says "cargué una demostración, preguntame"
     into the middle of an existing conversation is announcing it forgot. */
  const resumed = await restoreMem();
  /* Then the panel is painted from it. Loading and painting are separate
     steps now because the load is asynchronous; keeping them together is what
     let the panel draw an empty transcript for a frame before the real one
     arrived. */
  await welcome();
  /* The key comes back out of the platform credential store at boot. It is
     never written to `localStorage`, so without this the user would have to
     paste it again after every restart — which is what made it tempting to
     store it there in the first place. */
  if(TX.loaded){
    /* A floating panel is a window, not a column, so only the docked one
       opens itself on boot. */
    if(!GEOM.G.float) openConsoleIfDocked();
    go(TX.view);
  } else if(!DEMO_ENABLED){
    TX.txns = []; TX.loaded = false; TX.demo = false; TX.source = ''; reindex();
    openConsoleIfDocked(); go('pulso'); openIntake();
  } else {
    /* First run: open on the instrument, not on an empty form. The sample is
       generated with a fixed seed and labelled as fiction everywhere it shows. */
    TX.txns = demoExtract(); TX.loaded = true; TX.source = 'extracto de demostración'; TX.demo = true;
    reindex(); save();
    openConsoleIfDocked();
    go('pulso');
    log('ingest', 'demo extract generated · rows=' + TX.txns.length + ' · seed=fixed');

  }
}
/* A single handle for end-to-end tests: every part of the app is reachable
   from here, which is also how the agent's registry enumerates the screen. */
export { SPLASH, grow, init, openConsole, restore, save, savePrefs, setCurrency, setDateRange, setRange, splashState, toggleConsole, vaultStatus, wire };
