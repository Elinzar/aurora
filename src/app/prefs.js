/* ================================================================
   PREFS — the agent's projection of the settings dialog
   ------------------------------------------------------------
   The spotlight and the agent's voice both need two facts about
   how the product is configured. Publishing them from a leaf module
   keeps the dependency graph acyclic: neither of them has to know
   that a settings dialog exists, and the dialog does not have to
   know who reads it.
   ================================================================ */
const P = { notes:true, autoPoint:false, name:'', navigation:'button', tourStart:'auto', tourFinish:'auto', tourPace:2400, model:'gpt-5.6-luna' };
export { P };
