import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const at = Deno.args.indexOf('--fixtures');
const synthetic=Deno.args.includes('--synthetic');
const firstPass=Deno.args.includes('--first-pass');
const workerValue=Number(Deno.env.get('AV_DOCUMENT_WORKERS')||'1');
const requestedWorkers=Number.isFinite(workerValue)?Math.max(1,Math.min(8,Math.floor(workerValue)||1)):1;
// All pages talk to one host-side vault. Parallel browser workers would race
// on persistent ledger state, so keep this process serial until workers get
// isolated host/profile pairs of their own.
const workers=1;
if(requestedWorkers!==workers) console.log('Document verification uses one worker because all pages share one isolated host vault.');
if(!synthetic && !firstPass && (at < 0 || !Deno.args[at + 1])) throw new Error('Usage: deno task verify:documents --fixtures /path/to/accounting-test-data [--live], deno task verify:documents --synthetic --live, or deno task verify:first-pass --live');
const fixtures = firstPass?join(ROOT,'e2e-aurora/fixtures/agent-first-pass'):synthetic?'':resolve(Deno.args[at + 1]);
const firstPassManifest=firstPass?JSON.parse(await Deno.readTextFile(join(fixtures,'manifest.json'))):null;
const files = synthetic?[]:firstPass
  ? [...firstPassManifest.banks.flatMap(bank=>bank.files),...firstPassManifest.invalid.map(item=>item.file)]
  : ['bancos/banco_delta/movimientos_delta_2026.xlsx','bancos/banco_costa/movimientos_costa_2026.csv','banques_fmtp/extrait_compte_fmtp_2026.pdf'];
async function digest(file){ return [...new Uint8Array(await crypto.subtle.digest('SHA-256',await Deno.readFile(join(fixtures,file))))].map(value=>value.toString(16).padStart(2,'0')).join(''); }
const before = await Promise.all(files.map(digest));
const listener = Deno.listen({hostname:'127.0.0.1',port:Number(Deno.env.get('AV_DOCUMENT_PORT') || 0)});
const port = listener.addr.port; listener.close();
const origin = 'http://127.0.0.1:' + port;
const temporary = await Deno.makeTempDir({ prefix:'aurora-documents-' });
const artifacts = await Deno.makeTempDir({ prefix:'aurora-document-results-' });
const profileId='verify-'+crypto.randomUUID();
/* El libro y el perfil de datos quedan aislados por `AV_DATA_PROFILE`: la
   verificación nunca toca los movimientos de la persona. La sesión, en
   cambio, se comparte con la app a propósito. Copiada, el host aislado no
   puede refrescar el token vencido (la clave del keyring no está disponible
   en un proceso sin sesión de escritorio) y además arriesga consumir un
   refresh token de un solo uso que la app necesita. Compartida, el bloqueo
   de sesión coordina a los dos procesos y el refresco se escribe donde la
   app lo lee. */
const config = join(temporary,'playwright.config.ts');
const browserName = Deno.env.get('AV_BROWSER') || 'webkit';
const executablePath = Deno.env.get(browserName === 'chromium' ? 'AV_CHROMIUM_EXECUTABLE' : 'AV_WEBKIT_EXECUTABLE');
await Deno.writeTextFile(config, `export default { testDir:${JSON.stringify(join(ROOT,'e2e-aurora'))}, outputDir:${JSON.stringify(artifacts)}, timeout:90000, expect:{timeout:15000}, fullyParallel:true, workers:${workers}, use:{browserName:${JSON.stringify(browserName)},${executablePath ? 'launchOptions:{executablePath:' + JSON.stringify(executablePath) + '},' : ''}} };`);
const server = new Deno.Command(Deno.execPath(), { cwd:ROOT, args:['task','app'],env:{AV_PORT:String(port),AV_MODE:'development',AV_DEMO:'0',AV_DATA_PROFILE:profileId},stdout:'null',stderr:'null' }).spawn();
let code = 1, exited = false;
server.status.then(() => { exited = true; });
try {
  let ready = false;
  for(let attempt=0;attempt<100;attempt++){
    if(exited) throw new Error('Deno test host exited before becoming ready.');
    try { const response=await fetch(origin + '/api/app-mode'); await response.text(); if(response.ok){ready=true;break;} } catch {}
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  if(!ready) throw new Error('Deno test host did not start.');
  const grepAt=Deno.args.indexOf('--grep');
  const filter=grepAt>=0&&Deno.args[grepAt+1]?['--grep',Deno.args[grepAt+1]]:[];
  const spec=firstPass?(Deno.args.includes('--deterministic')?'first-pass-fixtures.spec.ts':'first-pass-live.spec.ts'):synthetic?'document-vision-live.spec.ts':'document-ingestion.spec.ts';
  const result = await new Deno.Command(Deno.build.os === 'windows' ? 'npx.cmd' : 'npx',{cwd:ROOT,args:['playwright','test','--config',config,spec,...filter],env:{AV_DOCUMENT_FIXTURES:fixtures,AV_FIRST_PASS_FIXTURES:firstPass?fixtures:'',AV_DOCUMENT_HOST:origin,AV_LIVE_DOCUMENTS:Deno.args.includes('--live')?'1':'0',AV_DOCUMENT_TRACE:Deno.env.get('AV_DOCUMENT_TRACE')||''},stdout:'inherit',stderr:'inherit'}).spawn().status;
  code=result.code;
} finally {
  if(!exited) server.kill('SIGTERM');await server.status;await Deno.remove(temporary,{recursive:true});
  if(code===0) await Deno.remove(artifacts,{recursive:true});
  else console.log('Failed verification artifacts retained at: '+artifacts);
  const after=await Promise.all(files.map(digest));
  if(JSON.stringify(before)!==JSON.stringify(after)) throw new Error('Source fixture bytes changed.');
  console.log('Source files unchanged (SHA-256):',JSON.stringify(Object.fromEntries(files.map((file,index)=>[file,after[index]]))));
}
Deno.exit(code);
