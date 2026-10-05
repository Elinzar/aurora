import { dataProfile } from '../host/lib/data-profile.js';
Deno.test('fresh ledger profiles have separate directories and encryption key identifiers',()=>{
 const get=id=>dataProfile(name=>({HOME:'/users/test',AV_DATA_PROFILE:id})[name]);
 const first=get('ingest-first'),second=get('ingest-second'),normal=get(undefined);
 if(first.dir===second.dir || first.key===second.key || first.key===normal.key) throw new Error('Profiles are not isolated');
 if(normal.dir!=='/users/test/.config/aurora-veil/vault') throw new Error('Default storage changed');
 for(const id of ['../auth','bad/profile']){let failed=false;try{get(id);}catch{failed=true;}if(!failed)throw new Error('Invalid profile accepted');}
});
