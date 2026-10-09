import test from 'node:test';
import assert from 'node:assert/strict';
import { KEY, record, summary } from '../src/agent/usage.js';

const memory=new Map();
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
  getItem:key=>memory.has(key)?memory.get(key):null,
  setItem:(key,value)=>memory.set(key,String(value)),
  removeItem:key=>memory.delete(key)
}});

test('Aurora usage counts only local Responses metadata and rolls up a 30-day window',()=>{
  memory.clear();
  const now=Date.UTC(2026,9,6);
  record({input_tokens:100,output_tokens:20,total_tokens:120},now-2*86400000);
  record({input_tokens:50,output_tokens:10,total_tokens:60},now);
  record({input_tokens:999,output_tokens:1,total_tokens:1000},now-31*86400000);
  assert.deepEqual(summary(now),{responses:2,inputTokens:150,outputTokens:30,totalTokens:180,reported:true,activeDays:2});
  const raw=JSON.parse(memory.get(KEY));
  assert.equal(raw.entries.length,3);
});

test('a response with no token report is counted without fabricating a token total',()=>{
  memory.clear();
  const now=Date.UTC(2026,9,6);
  record(null,now);
  assert.deepEqual(summary(now),{responses:1,inputTokens:0,outputTokens:0,totalTokens:0,reported:false,activeDays:1});
});
