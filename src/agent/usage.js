import { DAY_MS } from '../util/time.js';
const KEY='av.chatgpt.usage.v1';

function read(){
  try{
    const value=JSON.parse(localStorage.getItem(KEY)||'{}');
    return Array.isArray(value.entries)?value.entries.filter(row=>row&&Number.isFinite(row.at)):[];
  }catch{return [];}
}
function record(usage,at=Date.now()){
  const input=Number(usage?.input_tokens)||0,output=Number(usage?.output_tokens)||0;
  const reported=Number(usage?.total_tokens)||(input+output)||0;
  const entries=read();entries.push({at,input,output,total:reported});
  const min=at-90*DAY_MS;
  try{localStorage.setItem(KEY,JSON.stringify({entries:entries.filter(row=>row.at>=min).slice(-512)}));}catch{}
  return summary(at);
}
function summary(at=Date.now()){
  const min=at-30*DAY_MS;
  const entries=read().filter(row=>row.at>=min&&row.at<=at);
  return {
    responses:entries.length,
    inputTokens:entries.reduce((n,row)=>n+(row.input||0),0),
    outputTokens:entries.reduce((n,row)=>n+(row.output||0),0),
    totalTokens:entries.reduce((n,row)=>n+(row.total||0),0),
    reported:entries.some(row=>row.total>0),
    activeDays:new Set(entries.map(row=>new Date(row.at).toISOString().slice(0,10))).size
  };
}
export { KEY, record, summary };
