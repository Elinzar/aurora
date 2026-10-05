import { BUILD_MODE } from '../../shared/build-mode.js';
export let MODE = BUILD_MODE;
export async function loadMode(){
  try {
    const response = await fetch('/api/app-mode');
    if(response.ok){ const data = await response.json(); if(['production','development'].includes(data.mode)) MODE = data.mode; }
  } catch { /* embedded/static default */ }
  document.documentElement.dataset.appMode = MODE;
  if(MODE === 'production') document.getElementById('btn-demo')?.remove();
  return MODE;
}
