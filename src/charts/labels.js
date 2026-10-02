/* CHARTS/LABELS */
function barLabels(cv, items){
  const host = cv.parentNode;
  let row = host.querySelector('[data-vals]');
  if(!row){
    row = document.createElement('div');
    row.setAttribute('data-vals', '');
    row.className = 'vals';
    host.insertBefore(row, cv);
  }
  row.replaceChildren();
  items.forEach(it => {
    const s = document.createElement('span');
    s.textContent = it.t;
    s.style.left = it.p + '%';
    s.style.top = it.y + 'px';
    if(it.last) s.dataset.last = '1';
    if(it.dim) s.dataset.dim = '1';
    row.appendChild(s);
  });
}
export { barLabels };
