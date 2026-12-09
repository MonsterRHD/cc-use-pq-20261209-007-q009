import test from 'node:test';
import assert from 'node:assert/strict';
import { addSale, purchaseOf, saleUnits, saleTotal } from '../ledger/sales.js';
import { markedDate } from '../ledger/input.js';
import { deadlines, explainEligibility } from '../service/eligibility.js';
import { sample } from '../service/sample.js';
import { setup, epoch, open, receive, settle } from './helpers.js';

const time = new Date(epoch);
test('同一行的余分确定且总和等于实际小票', () => {
  const data = sample(time);
  const sale = purchaseOf(data,'T-210');
  const rows = saleUnits(sale);
  assert.deepEqual(rows.map(row=>row.id),['L1:1','L1:2','L1:3','L2:1']);
  assert.deepEqual(rows.map(row=>row.paid),[6001,6000,6000,12900]);
  assert.equal(rows.reduce((sum,row)=>sum+row.paid,0),30901);
  assert.equal(saleTotal(sale),30901);
  assert.equal(rows[0].variant,'YS-73');
  assert.equal(rows.at(-1).variant,'QQ-80');
});

test('按多种行金额和件数穷举分摊守恒且差额最多一分', () => {
  for (let quantity=1;quantity<=30;quantity++) {
    for (const paid of [1,17,60,6001,18245,399999]) {
      const units = saleUnits({ lines:[{ id:'LINE',variant:'SKU',quantity,paid }] });
      assert.equal(units.length,quantity);
      const money=units.map(row=>row.paid);
      assert.equal(money.reduce((a,b)=>a+b,0),paid);
      assert.ok(Math.max(...money)-Math.min(...money)<=1);
      assert.deepEqual(money,money.slice().sort((a,b)=>b-a));
      assert.equal(units.at(-1).id,'LINE:'+quantity);
    }
  }
});

test('小票登记拒绝无效金额、商品、日期、重复行及超量', () => {
  const data=sample(time);
  const base={ id:'T-900',store:'测试店',sold:'2026-12-05',
    lines:[{ id:'L1',variant:'YS-73',quantity:2,paid:15900 }] };
  assert.equal(markedDate('2024-02-29'),'2024-02-29');
  for (const fields of [
    [{ id:'T-210' },'duplicate-sale'],
    [{ sold:'2026-02-29' },'invalid-date'],
    [{ store:' ' },'invalid-text'],
    [{ lines:[] },'invalid-lines'],
    [{ lines:[null] },'invalid-line'],
    [{ lines:[{ ...base.lines[0],variant:'UNKNOWN' }] },'missing-variant'],
    [{ lines:[{ ...base.lines[0],paid:'15900' }] },'invalid-number'],
    [{ lines:[{ ...base.lines[0],paid:-1 }] },'invalid-number'],
    [{ lines:[base.lines[0],base.lines[0]] },'duplicate-line'],
    [{ lines:Array.from({length:5},(_,i)=>({...base.lines[0],id:'L'+i,quantity:30})) },'receipt-limit'],
  ]) {
    assert.throws(()=>addSale(data,{...base,...fields[0]}),{ code:fields[1] });
    assert.ok(!data.sales['T-900']);
  }
  const added=addSale(data,base);
  assert.equal(added.lines[0].paid,15900);
  assert.equal(saleUnits(added)[0].paid,7950);
});

test('期限在 UTC 的开头含端点、结束不含端点且原因独立', () => {
  const sale={ sold:'2026-11-01' };
  const check = stamp=>deadlines(sale,stamp);
  const phases = stamp=>Object.values(check(stamp)).map(row=>row.phase);
  assert.deepEqual(phases('2026-10-31T23:59:59.999Z'),['before-sale','before-sale','before-sale']);
  assert.deepEqual(phases('2026-11-01T00:00:00.000Z'),['open','open','open']);
  assert.equal(check('2026-11-07T23:59:59.999Z').fit.phase,'open');
  assert.equal(check('2026-11-08T00:00:00.000Z').fit.phase,'closed');
  assert.equal(check('2026-11-30T23:59:59.999Z').wash.phase,'open');
  assert.deepEqual(phases('2026-12-01T00:00:00.000Z'),['closed','closed','closed']);
  const status=explainEligibility(sale,[{eligible:true},{eligible:false}],'2026-11-09T00:00:00.000Z');
  assert.ok(status.canApply);
  assert.equal(status.unclaimed,1);
  assert.equal(status.inUse,1);
  assert.equal(status.reasons.find(row=>row.reason==='wash').days,30);
});

test('超过尺码窗口的小票仍可申请洗后问题，超期情况可解释', t => {
  const { desk,time:go }=setup(t);
  const lookup=desk.sale('T-198');
  assert.equal(lookup.eligibility.reasons.find(row=>row.reason==='fit').phase,'closed');
  assert.throws(()=>open(desk,'OPEN-1',{ sale:'T-198',reason:'fit' }),{ code:'out-of-window' });
  assert.equal(desk.receipts().visible.length,0);
  const valid=open(desk,'OPEN-2',{ sale:'T-198',reason:'wash' });
  assert.equal(valid.paid,9900);
  assert.equal(desk.sale('T-198').eligibility.unclaimed,0);
  go('2027-01-15T00:00:00.000Z');
  assert.equal(desk.sale('T-210').eligibility.canApply,false);
  assert.throws(()=>open(desk,'OPEN-3',{ unit:'L1:2',reason:'attachment' }),{ code:'out-of-window' });
  assert.equal(desk.receipts().counts.review,1);
});

test('从事件到结算冻结小票实际单件身份和实付', t => {
  const { desk }=setup(t);
  const first=open(desk,'OPEN-1');
  const second=open(desk,'OPEN-2',{ unit:'L1:2' });
  assert.equal(first.paid,6001);
  assert.equal(second.paid,6000);
  assert.equal(desk.sale('T-210').eligibility.inUse,2);
  const secondPaid=settle(desk,receive(desk,second,'TAG-2'),'PAY-2');
  const firstPaid=settle(desk,receive(desk,first,'TAG-1'),'PAY-1');
  assert.equal(secondPaid.settlement.value,6000);
  assert.equal(firstPaid.settlement.value,6001);
  assert.equal(desk.lookupPayment('PAY-2').unit,'L1:2');
  assert.equal(desk.lookupPayment('PAY-1').tag,'TAG-1');
  assert.equal(desk.receipts().refunded,12001);
  assert.equal(desk.sale('T-210').total,30901);
  assert.throws(()=>open(desk,'OPEN-3',{ unit:'L1:2' }),{ code:'unit-claimed' });
  assert.equal(desk.sale('T-210').units.find(row=>row.id==='L1:3').eligible,true);
});
