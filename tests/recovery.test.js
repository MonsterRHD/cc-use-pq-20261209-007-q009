import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { Ledger, validate, persist } from '../ledger/register.js';
import { Counter } from '../service/counter.js';
import { exportCloseout } from '../service/reconciliation.js';
import { setup, epoch, open, receive, settle } from './helpers.js';

test('同一操作按规范化对象重放，重启后保持原来结算事实', t=>{
  const { desk,file,clock }=setup(t);
  const a=open(desk,'OPEN-1');
  const before=receive(desk,a,'TAG-1');
  const fields={actor:'QIN',request:'CHECKOUT-1',reference:'PAY-1',expected:before.version,note:'退款成立'};
  const first=desk.complete(a.id,fields);
  assert.equal(first.replay,false);
  assert.equal(first.serial,3);
  const reopened=new Counter(new Ledger(file,{clock}));
  const again=reopened.complete(a.id,Object.fromEntries(Object.entries(fields).reverse()));
  assert.equal(again.replay,true);
  assert.deepEqual(again.settlement,first.settlement);
  assert.equal(again.serial,3);
  assert.equal(reopened.receipts().serial,3);
  assert.throws(()=>reopened.complete(a.id,{...fields,note:'另一决定'}),{code:'different-request'});
  assert.throws(()=>reopened.complete(a.id,{...fields,actor:'MEI'}),{code:'wrong-desk'});
  assert.equal(reopened.lookupPayment('PAY-1').value,6001);
  assert.throws(()=>reopened.lookupPayment('PAY-2'),{code:'missing-settlement'});
});

test('落盘失败后换出、结算和办理流水均保持一致，可重试原动作', t=>{
  let fault=false;
  const { desk,file,ledger,clock }=setup(t,(path,value)=>{
    if(fault) throw Error('模拟落盘失败');
    persist(path,value);
  });
  const a=open(desk,'OPEN-1',{remedy:'exchange',replacement:'YS-80'});
  const ready=receive(desk,a,'TAG-1');
  const body={actor:'QIN',request:'SETTLE-1',reference:'PAY-1',expected:ready.version,note:'交接'};
  const previous=readFileSync(file,'utf8');
  fault=true;
  assert.throws(()=>desk.complete(a.id,body),/模拟落盘失败/);
  assert.equal(readFileSync(file,'utf8'),previous);
  assert.equal(ledger.read(data=>data.receipts['QIN/SETTLE-1']),undefined);
  assert.equal(desk.case(a.id).status,'received');
  assert.equal(desk.stock().items[0].state,'at-counter');
  assert.equal(desk.shelf('YS-80').stock,1);
  assert.equal(desk.shelf('YS-80').held,1);
  assert.equal(desk.payments().length,0);
  fault=false;
  const complete=desk.complete(a.id,body);
  assert.equal(complete.replay,false);
  assert.equal(desk.shelf('YS-80').stock,0);
  assert.equal(desk.shelf('YS-80').held,0);
  assert.deepEqual(new Counter(new Ledger(file,{clock})).case(a.id),desk.case(a.id));
});

test('恢复严格核对付款、业务引用、库存流水和操作回执', t=>{
  const { desk,file,clock }=setup(t);
  const a=open(desk,'OPEN-1',{remedy:'exchange',replacement:'YS-80'});
  settle(desk,receive(desk,a,'TAG-1'),'PAY-1');
  desk.count({actor:'XI',request:'COUNT-1',variant:'YS-80',expected:0,counted:2,note:'补点'});
  const normal=JSON.parse(readFileSync(file,'utf8'));
  validate(normal,epoch);
  for (const corruption of [
    value=>{value.claims.A1.paid=1;},
    value=>{value.claims.A1.settlement.unit='L1:3';},
    value=>{value.custody['TAG-1'].claim='A9';},
    value=>{value.counts[0].after=99;},
    value=>{delete value.receipts['MEI/OPEN-1'];},
  ]) {
    const snapshot=structuredClone(normal);
    corruption(snapshot);
    assert.throws(()=>validate(snapshot,epoch),{code:'ledger'});
    const raw=JSON.stringify(snapshot);
    writeFileSync(file,raw);
    assert.throws(()=>new Ledger(file,{clock}),{code:'ledger'});
    assert.equal(readFileSync(file,'utf8'),raw);
  }
});

test('日期、门店和一次次实际结算在同一对账结果中守恒', t=>{
  const { desk,time }=setup(t);
  const a=receive(desk,open(desk,'OPEN-1'),'TAG-1');
  const b=receive(desk,open(desk,'OPEN-2',{ sale:'T-198',reason:'attachment' }),'TAG-2');
  const c=receive(desk,open(desk,'OPEN-3',{ unit:'L1:2',remedy:'exchange',replacement:'YS-80' }),'TAG-3');
  settle(desk,a,'PAY-1');
  time('2026-12-10T09:00:00.000Z');
  settle(desk,b,'PAY-2');
  settle(desk,c,'PAY-3');
  const all=desk.closeout(null,null);
  assert.deepEqual(all.totals,{cases:3,refunds:2,refunded:15901,exchanges:1});
  assert.deepEqual(all.days.map(row=>row.day),['2026-12-10','2026-12-09']);
  const latest=desk.closeout('2026-12-10','2026-12-10');
  assert.equal(latest.payments.length,2);
  assert.deepEqual([latest.totals.refunded,latest.totals.exchanges],[9900,1]);
  assert.equal(latest.days[0].stores.length,2);
  assert.ok(latest.payments.some(row=>row.store==='南河街店' && row.purchased==='2026-12-01'));
  assert.throws(()=>desk.closeout('2026-12-12','2026-12-10'),{code:'invalid-interval'});
  assert.throws(()=>desk.closeout('2026-12-32',null),{code:'invalid-date'});
  assert.equal(desk.closeout('2026-12-11',null).payments.length,0);
  const rows=exportCloseout(latest).trimEnd().split('\n');
  assert.equal(rows.length,3);
  assert.ok(rows.some(row=>row.includes('PAY-2') && row.includes('9900')));
  assert.ok(rows.every(row=>!row.includes('PAY-1')));
});

test('柜台选择过滤不改变全局对账，拒绝重复保管签和结算号', t=>{
  const { desk }=setup(t);
  const a=receive(desk,open(desk,'OPEN-1'),'TAG-1');
  const b=open(desk,'OPEN-2',{ unit:'L1:2' });
  assert.equal(desk.receipts('review').visible[0].id,b.id);
  assert.equal(desk.receipts('received').visible[0].id,a.id);
  assert.equal(desk.receipts('received').counts.review,1);
  assert.throws(()=>receive(desk,b,'TAG-1','verified',{request:'R-DUP'}),{code:'duplicate-tag'});
  assert.equal(desk.case(b.id).status,'review');
  const ready=receive(desk,b,'TAG-2');
  settle(desk,a,'PAY-1');
  assert.throws(()=>settle(desk,ready,'PAY-1',{request:'C-DUP'}),{code:'duplicate-settlement'});
  assert.equal(desk.case(b.id).status,'received');
  assert.equal(desk.payments('T-198').length,0);
  assert.equal(desk.payments('T-210').length,1);
  assert.equal(desk.closeout(null,null).totals.refunded,6001);
});

test('对账导出保留正常数值并区分来源文本和空字段', t=>{
  const { desk }=setup(t);
  desk.saleEntry({
    actor:'QIN',request:'IMPORT-1',id:'T-Q',store:'=梧桐店\t新区',
    sold:'2026-12-08',lines:[{id:'L1',variant:'YS-73',quantity:2,paid:6001}],
  });
  const opened=open(desk,'OPEN-Q',{sale:'T-Q'});
  const paid=settle(desk,receive(desk,opened,'TAG-Q'),'PAY-Q');
  assert.equal(paid.settlement.value,3001);
  const report=desk.closeout('2026-12-09','2026-12-09');
  assert.equal(report.days[0].stores[0].store,'=梧桐店\t新区');
  const [head,line,ending]=exportCloseout(report).split('\n');
  assert.equal(ending,'');
  assert.equal(head.split('\t').length,9);
  const cells=line.split('\t');
  assert.equal(cells.length,9);
  assert.equal(cells[0],'2026-12-09');
  assert.equal(cells[1],"'=梧桐店 新区");
  assert.equal(cells[7],'3001');
  assert.equal(cells[8],'');
  assert.equal(desk.closeout('2026-12-09','2026-12-09').payments[0].reference,'PAY-Q');
});
