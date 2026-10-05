import { BUILD_MODE } from '../../shared/build-mode.js';
export let MODE = BUILD_MODE;
export let DEMO_ENABLED = MODE === 'development';
export async function loadMode(){
  try {
    const response = await fetch('/api/app-mode');
    if(response.ok){ const data = await response.json(); if(['production','development'].includes(data.mode)) MODE = data.mode; DEMO_ENABLED = MODE === 'development' && data.demoEnabled !== false; }
  } catch { /* embedded/static default */ }
  document.documentElement.dataset.appMode = MODE;
  if(!DEMO_ENABLED) document.getElementById('btn-demo')?.remove();
  return MODE;
}
