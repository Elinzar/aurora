import { accountOf, authorizeUrl, AUTH, DYNAMIC_CLIENT, exchange, expiring, fetchJwks,
  grantedScopes, issuedFrom, newAttempt, OAuthError, planGranted, preflight, refresh,
  revoke, SCOPE_IDENTITY, SCOPE_PLAN, tokenTiming, verifyIdToken } from './oauth.js';

/** OAuth state lives here; the UI only displays changes and requests actions. */
export function createSession({ bridge, fetchImpl = (input, init) => fetch(input, init), now = Date.now, onEvent = (_event) => {}, onChange = (_record) => {} }){
  let record = null, loaded = false, loadFlight = null, loginFlight = null, refreshFlight = null;
  let revision = 0, unsaved = false, unsavedBase = null, lastError = '', loginState = '';
  const terminal = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired',
    'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused', 'bad-token', 'account-mismatch', 'invalid-token-response']);
  const publish = value => { record = value; onChange(value); };
  async function call(name, args = {}){
    const result = await bridge(name, args);
    if(!result?.ok) throw new OAuthError(result?.reason || 'host-failed', result?.reason_es || result?.reason || 'No pude comunicarme con la aplicación instalada.');
    return result;
  }
  async function store(value){
    const result = await call('token_put', { auth:value });
    unsaved = false;
    unsavedBase = null;
    return result;
  }
  async function load(){
    if(loaded) return record;
    if(!loadFlight) loadFlight = (async () => {
      const version = revision;
      const result = await bridge('token_get');
      if(version === revision){
        const value = result?.auth;
        publish(value?.client_id?.startsWith('oaiapp_') ? value : null);
        loaded = true;
      }
      return record;
    })().finally(() => { loadFlight = null; });
    return loadFlight;
  }
  // Refresh the in-memory view from durable storage while a host-level lock is
  // held. If this process has a rotated token whose write failed, retry it
  // only while disk still contains the exact credentials it replaced; a newer
  // generation from another process always wins.
  async function reload(){
    await load();
    const local=record, localUnsaved=unsaved, base=unsavedBase;
    const result=await call('token_get');
    const disk=result?.auth?.client_id?.startsWith('oaiapp_')?result.auth:null;
    const same=(a,b)=>!!a&&!!b&&a.client_id===b.client_id&&a.access_token===b.access_token&&a.refresh_token===b.refresh_token;
    if(localUnsaved&&local&&((!disk&&!base)||same(disk,base))){
      try { await store(local); publish(local); loaded=true; return record; }
      catch(error){ lastError=(error instanceof Error?error.message:String(error)); return local; }
    }
    ++revision;
    publish(disk); loaded=true; unsaved=false; unsavedBase=null;
    return record;
  }
  async function login(options = {}){
    if(loginFlight) return loginFlight;
    loginFlight = (async () => {
      let version = revision;
      let state = '', stage = 'load';
      try {
        await load();
        if(refreshFlight) await refreshFlight;
        version = ++revision;
        const previous = record;
        const first = !!options.newRegistration || !previous?.client_id;
        const client = first ? DYNAMIC_CLIENT : previous.client_id;
        const usePlan = options.usePlan ?? (first ? true : previous.usePlan);
        const host = await call('host_id');
        const attempt = await newAttempt();
        state = attempt.state; loginState = state;
        const listener = await call('oauth_arm', { state });
        const redirect = listener.uri || (await call('redirect_uri')).uri;
        const cfg = { client_id:client, host_id:host.id, redirect_uri:redirect,
          first_registration:first, name_hint:'Aurora Agente Personal Financiero',
          scope:SCOPE_IDENTITY + (usePlan ? ' ' + SCOPE_PLAN : ''),
          id_token:first ? '' : previous.id_token, login_hint:first ? '' : previous.account?.email,
          request_consent:!first && usePlan && !planGranted(previous.scope) };
        const ready = preflight(cfg);
        if(!ready.ok) throw new OAuthError(ready.reason, ready.reason_es);
        const authorize = authorizeUrl(cfg, attempt);
        const opened = await call('oauth_open', { url:authorize });
        stage = 'callback';
        const got = await call('oauth_await', { state });
        /* Un timeout no es un desajuste de state: son dos fallas distintas y
           el mensaje tiene que decir cuál pasó. Si además el navegador no
           llegó a abrirse, la persona necesita la dirección para abrirla a
           mano; sin eso el intento no tiene salida. */
        if(!got?.ok && got?.reason === 'timeout'){
          throw new OAuthError('browser-timeout', opened?.started === false
            ? 'No pude abrir el navegador. Abrí esta dirección y volvé a intentar:\n' + authorize
            : 'No volví a recibir el enlace. Podés intentar de nuevo.');
        }
        if(got.state !== state) throw new OAuthError('state-mismatch', 'El retorno no coincide con el inicio de sesión.');
        const issued = issuedFrom(got);
        if(first && !issued.startsWith('oaiapp_')) throw new OAuthError('registration-incomplete', 'OpenAI no devolvió el identificador emitido de la aplicación.');
        if(!first && issued && issued !== client) throw new OAuthError('client-mismatch', 'OpenAI devolvió otro cliente. No reemplazo esta cuenta.');
        const clientId = first ? issued : client;
        stage = 'exchange';
        const tokens = await exchange({ client_id:clientId, redirect_uri:redirect, code:got.code, verifier:attempt.verifier }, fetchImpl);
        const timing = tokenTiming(tokens, now());
        if(typeof tokens.id_token !== 'string' || !tokens.id_token) throw new OAuthError('no-id-token', 'OpenAI no devolvió un token de identidad.');
        stage = 'identity';
        const claims = await verifyIdToken(tokens.id_token, { jwks:await fetchJwks(fetchImpl), issuer:AUTH,
          audience:clientId, nonce:attempt.nonce, now:now() });
        if(!first && previous.sub && claims.sub !== previous.sub) throw new OAuthError('account-mismatch', 'La identidad verificada no coincide con la cuenta elegida.');
        if(version !== revision) throw new OAuthError('cancelled', 'Se canceló el inicio de sesión.');
        const value = { client_id:clientId, host_id:host.id, sub:claims.sub, account:accountOf(claims),
          access_token:tokens.access_token, refresh_token:tokens.refresh_token, id_token:tokens.id_token,
          ...timing, scope:tokens.scope || SCOPE_IDENTITY, granted:Array.from(grantedScopes(tokens.scope)),
          usePlan:!!usePlan && planGranted(tokens.scope) };
        stage = 'save';
        const saved = await store(value);
        await onEvent({ stage:'complete', ok:true });
        publish(value); loaded = true; lastError = '';
        return { ok:true, account:value.account, usePlan:value.usePlan, onDisk:false, memoryOnly:!!saved.memoryOnly,
          note:[!value.usePlan ? 'Identidad conectada. Para responder, autorizá el uso de tu plan de ChatGPT.' : '',
            saved.memoryOnly ? 'El almacén de credenciales no está disponible: la sesión queda sólo en memoria hasta cerrar Aurora.' : ''].filter(Boolean).join(' ') };
      } catch (error){
        lastError = (error instanceof Error ? error.message : String(error));
        await onEvent({ stage, ok:false, code:(error instanceof OAuthError ? error.code : '') || 'login-failed' });
        return { ok:false, reason:(error instanceof OAuthError ? error.code : '') || 'login-failed', reason_es:'Inicio de sesión: ' + stage + '. ' + (error instanceof Error ? error.message : String(error)) };
      } finally { if(state) await bridge('oauth_cancel', { state }); loginState = ''; }
    })().finally(() => { loginFlight = null; });
    return loginFlight;
  }
  async function live(){
    await load();
    if(loginFlight) return null;
    if(refreshFlight) return refreshFlight;
    if(!record?.access_token){
      if(unsaved) { try { await store(record); } catch (error) { lastError = (error instanceof Error ? error.message : String(error)); } }
      return null;
    }
    if(!unsaved && !expiring(record, undefined, now())) return record;
    refreshFlight = (async () => {
      const current = record, version = revision;
      try {
        if(unsaved) await store(current);
        if(!expiring(current, undefined, now())) return current;
        const tokens = await refresh(current, fetchImpl);
        const timing = tokenTiming(tokens, now());
        if(tokens.id_token){
          const identity = await verifyIdToken(tokens.id_token, { jwks:await fetchJwks(fetchImpl), issuer:AUTH, audience:current.client_id, now:now() });
          if(current.sub && identity.sub !== current.sub) throw new OAuthError('account-mismatch', 'La identidad renovada no coincide con esta cuenta.');
        }
        if(version !== revision) return null;
        const scope = tokens.scope ?? current.scope;
        const value = { ...current, ...timing, access_token:tokens.access_token,
          refresh_token:tokens.refresh_token || current.refresh_token,
          id_token:tokens.id_token || current.id_token, scope, granted:Array.from(grantedScopes(scope)),
          usePlan:current.usePlan && planGranted(scope) };
        // Save the rotated token in memory before persistence; retry that write
        // on the next request instead of replaying the old refresh token.
        unsavedBase=current; publish(value); unsaved = true;
        await store(value); lastError = '';
        return value;
      } catch (error){
        lastError = (error instanceof Error ? error.message : String(error));
        if(version === revision && terminal.has((error instanceof OAuthError ? error.code : ''))){
          const value = registration(current);
          unsavedBase=current; publish(value); unsaved = true;
          try { await store(value); } catch { /* retry persistence on the next action */ }
        }
        return null;
      }
    })().finally(() => { refreshFlight = null; });
    return refreshFlight;
  }
  function registration(value){
    return value ? { client_id:value.client_id, host_id:value.host_id, sub:value.sub,
      account:value.account, scope:value.scope, usePlan:false } : null;
  }
  async function logout(){
    await load();
    if(refreshFlight) await refreshFlight;
    ++revision;
    if(loginState) await bridge('oauth_cancel', { state:loginState });
    if(loginFlight) await loginFlight;
    const previous = record;
    let confirmed = true;
    try { await revoke(previous, fetchImpl); } catch { confirmed = false; }
    const retained = registration(previous);
    if(retained) await store(retained);
    else await call('token_clear');
    publish(retained); loaded = true;
    return { ok:true, note:confirmed ? '' : 'Cerré la sesión local. No pude confirmar la revocación remota; podés desconectar Aurora desde los ajustes de ChatGPT.' };
  }
  async function plan(on){
    await load();
    if(on) return login({ usePlan:true });
    if(loginFlight) await loginFlight;
    if(refreshFlight) await refreshFlight;
    ++revision;
    if(record){ const value = { ...record, usePlan:false }; await store(value); publish(value); }
    return { ok:true, usePlan:false };
  }
  return { load, reload, login, live, logout, plan, error:() => lastError, current:() => record };
}
