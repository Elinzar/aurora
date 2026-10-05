/** Serialize credential decisions across native host processes. The OS drops
 * this advisory lock if a process exits or crashes. The lock file deliberately
 * remains in place so every process locks the same inode.
 * @template T
 * @param {string} configDir
 * @param {() => Promise<T>} run
 * @returns {Promise<T>}
 */
export async function withSessionLock(configDir, run){
  await Deno.mkdir(configDir,{recursive:true,mode:0o700});
  const file=await Deno.open(configDir+'/session.lock',{create:true,read:true,write:true,mode:0o600});
  try{
    await file.lock(true);
    return await run();
  }finally{
    try{await file.unlock();}finally{file.close();}
  }
}
