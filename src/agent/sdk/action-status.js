/** A human-readable live caption for each distinct agent operation. */
function actionStatus(call){
  const key=String(call?.name||'').replace(/^aurora\./,'');
  const args=call?.args||{};
  if(key==='manage_memory'){
    if(args.action==='save') return 'Memorizando tu pedido';
    if(args.action==='clear'||args.action==='forget') return 'Actualizando lo que recuerdo';
    if(args.action==='search') return 'Buscando en tus preferencias';
    if(args.action==='list') return 'Consultando lo que recuerdo';
    return 'Revisando la memoria de Aurora';
  }
  if(key==='inspect_ledger'){
    const status={
      overview:'Analizando tus finanzas',
      groups:'Comparando tus movimientos por grupo',
      rows:'Buscando los movimientos solicitados',
      category:'Revisando esa categoría',
      screen:'Buscando dónde mostrarlo en pantalla'
    };
    return status[args.kind]||'Revisando tu libro';
  }
  return ({
    edit_movements:'Actualizando los movimientos',
    present_insight:'Preparando la explicación en pantalla',
    configure_view:'Ajustando la vista y el período',
    export_ledger:'Preparando el archivo para exportar',
    remove_data:'Actualizando los datos del libro'
  })[key]||'Revisando tu pedido';
}

export { actionStatus };
