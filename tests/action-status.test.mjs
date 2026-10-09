import assert from 'node:assert/strict';
import test from 'node:test';
import { actionStatus } from '../src/agent/sdk/action-status.js';

test('each visible agent action has its own live caption', () => {
  const cases = [
    [{name:'inspect_ledger',args:{kind:'groups'}},'Comparando tus movimientos por grupo'],
    [{name:'edit_movements'},'Actualizando los movimientos'],
    [{name:'present_insight'},'Preparando la explicación en pantalla'],
    [{name:'configure_view'},'Ajustando la vista y el período'],
    [{name:'export_ledger'},'Preparando el archivo para exportar'],
    [{name:'remove_data'},'Actualizando los datos del libro']
  ];
  for(const [call,expected] of cases) assert.equal(actionStatus(call),expected);
});

test('saving profile memory has the requested dedicated message', () => {
  assert.equal(actionStatus({name:'manage_memory',args:{action:'save'}}),'Memorizando tu pedido');
});
