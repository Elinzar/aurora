/** Ledger profiles isolate ingestion runs; OAuth retains its normal location. */
export function dataProfile(env){
  const base=env('XDG_CONFIG_HOME') || (env('HOME') || env('USERPROFILE') || '.') + '/.config';
  const root=base.replace(/\/+$/,'')+'/aurora-veil';
  const id=env('AV_DATA_PROFILE');
  if(id && !/^[a-z0-9-]{1,80}$/.test(id)) throw new Error('Invalid AV_DATA_PROFILE.');
  return {dir:root+(id?'/profiles/'+id:'')+'/vault',key:'aurora-veil.data-key'+(id?'.'+id:''),id:id || null};
}
