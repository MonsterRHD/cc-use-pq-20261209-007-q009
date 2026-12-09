import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, open, receive, settle, cancel } from './helpers.js';

const exchange={remedy:'exchange',replacement:'YS-80'};
const select=(desk,unit,request,props={})=>open(desk,request,{...exchange,unit,...props});

test('两个顾客竞争相同规格时一个可预留，取消保持实有数并解除承诺', t => {
  const { desk }=setup(t);
  const a=select(desk,'L1:1','OPEN-1');
  assert.equal(a.hold.active,true);
  assert.equal(a.hold.shelf.held,1);
  assert.equal(a.hold.shelf.available,0);
  assert.throws(()=>select(desk,'L1:2','OPEN-2'),{code:'no-stock'});
  assert.equal(desk.sale('T-210').units[1].eligible,true);
  const removed=cancel(desk,a);
  assert.equal(removed.status,'cancelled');
  assert.equal(removed.hold.active,false);
  assert.equal(desk.shelf('YS-80').available,1);
  const b=select(desk,'L1:2','OPEN-2');
  assert.equal(b.id,'A2');
  assert.equal(desk.shelf('YS-80').stock,1);
  assert.equal(desk.receipts().counts.cancelled,1);
});

test('换货只允许同款规格，退款与验收不得提前扣货', t => {
  const { desk }=setup(t);
  assert.throws(()=>select(desk,'L1:1','OPEN-ERR',{ replacement:'QQ-80' }),{code:'different-family'});
  const refund=open(desk,'OPEN-1',{ unit:'L1:1' });
  assert.equal(refund.hold,null);
  const replacement=select(desk,'L1:2','OPEN-2');
  assert.equal(desk.shelf('YS-80').stock,1);
  assert.throws(()=>settle(desk,replacement,'ERR-1'),{code:'need-receipt'});
  const ready=receive(desk,replacement,'TAG-2');
  assert.equal(desk.shelf('YS-80').stock,1);
  assert.equal(ready.status,'received');
  const outcome=settle(desk,ready,'PAY-2');
  assert.equal(outcome.settlement.replacement,'YS-80');
  assert.equal(outcome.settlement.value,0);
  assert.equal(desk.shelf('YS-80').stock,0);
  assert.equal(desk.shelf('YS-80').held,0);
  assert.equal(desk.shelf('YS-73').stock,4);
  assert.equal(desk.case(refund.id).status,'review');
});

test('预留精确到期、其他人可以占用，原实物仍能查看', t => {
  const { desk,time }=setup(t);
  const a=receive(desk,select(desk,'L1:1','OPEN-1'),'TAG-1');
  time('2026-12-09T08:19:59.999Z');
  assert.equal(desk.case(a.id).hold.active,true);
  assert.equal(desk.receipts().waitingStock,0);
  time('2026-12-09T08:20:00.000Z');
  assert.equal(desk.case(a.id).hold.active,false);
  assert.equal(desk.receipts().waitingStock,1);
  const b=select(desk,'L1:2','OPEN-2');
  assert.equal(b.hold.active,true);
  assert.throws(()=>settle(desk,a,'PAY-1'),{code:'hold-expired'});
  assert.equal(desk.case(a.id).custodyItem.tag,'TAG-1');
  assert.equal(desk.case(a.id).status,'received');
  cancel(desk,b,'CANCEL-2');
  assert.equal(settle(desk,a,'PAY-1').settlement.replacement,'YS-80');
  assert.equal(desk.shelf('YS-80').stock,0);
  assert.equal(desk.receipts().waitingStock,0);
});

test('盘点检查所见原值、实际库存和受保护预留，并生成库存流水', t => {
  const { desk }=setup(t);
  const a=select(desk,'L1:1','OPEN-1');
  const count={actor:'XI',request:'COUNT-1',variant:'YS-80',expected:1,counted:0,note:'账中单件待核'};
  assert.throws(()=>desk.count(count),{code:'protected-holds'});
  assert.throws(()=>desk.count({...count,expected:0}),{code:'inventory-changed'});
  assert.throws(()=>desk.count({...count,actor:'MEI'}),{code:'wrong-desk'});
  assert.equal(desk.stock().counts.length,0);
  const extra=desk.count({...count,counted:3});
  assert.equal(extra.shelf.available,2);
  const receipt=settle(desk,receive(desk,a,'TAG-1'),'PAY-1');
  assert.equal(receipt.claim.status,'completed');
  const journal=desk.journal('YS-80');
  assert.equal(journal.opening,1);
  assert.equal(journal.net,1);
  assert.deepEqual(journal.rows.map(row=>[row.type,row.before,row.after,row.change]),[
    ['issue',3,2,-1],['count',1,3,2],
  ]);
  assert.equal(journal.rows[0].label,'PAY-1');
  assert.equal(journal.current.held,0);
});

test('实物不符和收后取消需要归还之后才能重新办理同一件', t => {
  const { desk }=setup(t);
  const a=select(desk,'L1:1','OPEN-1');
  const rejected=receive(desk,a,'TAG-BAD','mismatch');
  assert.equal(rejected.status,'rejected');
  assert.equal(desk.shelf('YS-80').available,1);
  assert.equal(desk.sale('T-210').units[0].eligible,false);
  assert.throws(()=>settle(desk,rejected,'ERR-1'),{code:'need-receipt'});
  const move={actor:'XI',request:'MOVE-1',state:'returned',note:'原物退回顾客'};
  assert.throws(()=>desk.custody('TAG-BAD',{...move,state:'quarantined'}),{code:'wrong-custody'});
  assert.equal(desk.custody('TAG-BAD',move).item.state,'returned');
  assert.equal(desk.sale('T-210').units[0].eligible,true);
  const next=receive(desk,select(desk,'L1:1','OPEN-2'),'TAG-OK');
  assert.throws(()=>desk.custody('TAG-OK',{...move,request:'MOVE-2'}),{code:'wrong-custody'});
  const stopped=cancel(desk,next,'STOP-2');
  assert.equal(stopped.status,'cancelled');
  assert.equal(desk.shelf('YS-80').available,1);
  assert.equal(desk.custody('TAG-OK',{...move,request:'MOVE-2'}).item.state,'returned');
  assert.equal(desk.sale('T-210').units[0].eligible,true);
  assert.equal(desk.stock('returned').items.length,2);
});

test('正式退款后只准隔离保管，归档不会增减可售库存', t => {
  const { desk }=setup(t);
  const a=open(desk,'OPEN-1');
  const b=receive(desk,a,'TAG-1');
  assert.throws(()=>receive(desk,a,'TAG-2'),{code:'case-changed'});
  const paid=settle(desk,b,'PAY-1');
  const before=desk.shelf('YS-73');
  assert.equal(paid.settlement.value,6001);
  const accepted={actor:'XI',request:'MOVE-1',state:'quarantined',note:'入隔离柜'};
  assert.throws(()=>desk.custody('TAG-1',{...accepted,state:'returned'}),{code:'wrong-custody'});
  const moved=desk.custody('TAG-1',accepted);
  assert.equal(moved.item.state,'quarantined');
  assert.equal(desk.stock('at-counter').items.length,0);
  assert.equal(desk.stock('quarantined').items[0].tag,'TAG-1');
  assert.equal(desk.custody('TAG-1',accepted).replay,true);
  assert.throws(()=>desk.custody('TAG-1',{...accepted,request:'MOVE-2'}),{code:'custody-closed'});
  assert.deepEqual(desk.shelf('YS-73'),before);
  assert.deepEqual(desk.lookupPayment('PAY-1'),{claim:a.id,...paid.settlement});
});
