import { createLockedSession } from '../host/lib/chatgpt-session.js';
const assertEquals=(actual,expected)=>{if(actual!==expected)throw new Error(`Expected ${String(expected)}, got ${String(actual)}`);};

Deno.test('isolated native sessions share one durable refresh rotation',async()=>{
  const dir=await Deno.makeTempDir();
  const now=1_700_000_000_000;
  const scope='openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
  let stored={client_id:'oaiapp_test',access_token:'old-access',refresh_token:'old-refresh',
    saved_at:now-55*60_000,expires_at:now+5*60_000,usePlan:true,scope,sub:'subject'};
  let rotations=0;
  const bridge=async(name,args={})=>{
    if(name==='token_get') return {ok:true,auth:structuredClone(stored)};
    if(name==='token_put'){stored=structuredClone(args.auth);return {ok:true};}
    return {ok:true};
  };
  const fetchImpl=async()=>{
    rotations++;
    await new Promise(resolve=>setTimeout(resolve,20));
    return Response.json({access_token:'new-access',refresh_token:'new-refresh',expires_in:3600,scope});
  };
  try{
    const first=createLockedSession(bridge,fetchImpl,dir);
    const second=createLockedSession(bridge,fetchImpl,dir);
    const [a,b]=await Promise.all([first.live(),second.live()]);
    assertEquals(rotations,1);
    assertEquals(a?.access_token,'new-access');
    assertEquals(b?.access_token,'new-access');
    assertEquals(stored.refresh_token,'new-refresh');
    const info=await Deno.stat(dir+'/session.lock');
    assertEquals(info.isFile,true);
    assertEquals((info.mode||0)&0o077,0);
  }finally{await Deno.remove(dir,{recursive:true});}
});
