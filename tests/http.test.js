import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { start } from '../app.js';
import { compile } from '../delivery/compile.js';
import { epoch } from './helpers.js';

async function backend(t) {
  const root=await mkdtemp(join(tmpdir(),'returns-http-'));
  const assets=join(root,'dist');
  const manifest=await compile(assets);
  const clerk=await start({ port:0,database:join(root,'desk.json'),assets,clock:()=>new Date(epoch) });
  t.after(async ()=>{
    await new Promise(done=>clerk.server.close(done));
    await rm(root,{recursive:true,force:true});
  });
  const post=(path,body)=>fetch(clerk.origin+path,{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
  });
  const get=path=>fetch(clerk.origin+path);
  return {post,get,manifest,assets};
}

const newClaim={ actor:'MEI',request:'OPEN-1',sale:'T-210',unit:'L1:1',reason:'wash',remedy:'refund',note:'验证结算' };
test('小票到实际结算、隔离、对账的 HTTP 响应一致',async t=>{
  const {get,post}=await backend(t);
  const ticket=await (await get('/api/sale/T-210')).json();
  assert.equal(ticket.total,30901);
  assert.equal(ticket.units[0].paid,6001);
  const opened=await post('/api/case',newClaim);
  assert.equal(opened.status,200);
  const {claim}=await opened.json();
  assert.equal(claim.id,'A1');
  const release=await post('/api/case/A1/receive',{
    actor:'MEI',request:'RECV-1',expected:claim.version,tag:'TAG-1',result:'verified',note:'同本单实物'});
  assert.equal(release.status,200);
  const reading=await release.json();
  const fields={actor:'QIN',request:'SETTLE-1',expected:reading.claim.version,reference:'PAY-1',note:'确认原渠道退款'};
  const checkout=await post('/api/case/A1/settle',fields);
  assert.equal(checkout.status,200);
  const paid=await checkout.json();
  assert.equal(paid.settlement.value,6001);
  assert.equal((await (await post('/api/case/A1/settle',fields)).json()).replay,true);
  const stock=await (await get('/api/stock')).json();
  assert.equal(stock.items[0].state,'at-counter');
  const disposition=await post('/api/custody/TAG-1',{
    actor:'XI',request:'MOVE-1',state:'quarantined',note:'入隔离区'});
  assert.equal(disposition.status,200);
  const summary=await (await get('/api/closeout?start=2026-12-09&end=2026-12-09')).json();
  assert.equal(summary.totals.refunded,6001);
  assert.deepEqual(summary.payments.map(row=>row.reference),['PAY-1']);
  const print=await get('/api/closeout?download=1');
  assert.match(print.headers.get('content-type'),/text\/tab-separated-values/);
  assert.match(await print.text(),/PAY-1\tA1\tT-210\tL1:1\t退款\t6001/);
  const old=await (await get('/api/payments/PAY-1')).json();
  assert.deepEqual(old,{claim:'A1',...paid.settlement});
});

test('过时、岗位错误、错误类型与无效路由不会写入新状态',async t=>{
  const {get,post}=await backend(t);
  const unauthorized=await post('/api/case',{...newClaim,actor:'XI'});
  assert.equal(unauthorized.status,403);
  assert.equal((await unauthorized.json()).code,'wrong-desk');
  for (const [path,code] of [
    ['/api/sale/UNKNOWN','missing-sale'],['/api/case/A8','missing-claim'],
    ['/api/payments/UNKNOWN','missing-settlement'],['/api/nothing','missing-route'],
  ]) {
    const query=await get(path);
    assert.equal(query.status,404);
    assert.equal((await query.json()).code,code);
  }
  const created=await post('/api/case',newClaim);
  assert.equal(created.status,200);
  const wrong=await post('/api/case/A1/receive',{
    actor:'MEI',request:'RECV-1',expected:2,tag:'TAG-1',result:'verified',note:'未提交前先查' });
  assert.equal(wrong.status,409);
  assert.equal((await wrong.json()).code,'case-changed');
  const bad=await post('/api/case',null);
  assert.equal(bad.status,400);
  assert.equal((await bad.json()).code,'invalid-body');
  const total=await (await get('/api/queue')).json();
  assert.equal(total.serial,1);
  assert.equal(total.visible[0].status,'review');
  const noJSON=await post('/api/case',{...newClaim,request:'OPEN-NEW',unit:'L1:9'});
  assert.equal(noJSON.status,404);
});

test('真实构建入口、字节、资源响应和按需引用吻合',async t=>{
  const {get,manifest,assets}=await backend(t);
  const initial=await get('/');
  const monolith=await get('/?mode=single');
  assert.ok((await initial.text()).includes(manifest.entries.default));
  assert.ok((await monolith.text()).includes(manifest.entries.single));
  const start=manifest.chunks.find(item=>item.name===manifest.entries.default);
  const shell=manifest.chunks.find(item=>item.name===manifest.entries.single);
  assert.equal(shell.dynamic.length,0);
  assert.ok(start.dynamic.length>=5);
  assert.ok(start.size<shell.size*0.6);
  for (const chunk of manifest.chunks) {
    const response=await get('/static/'+chunk.name);
    assert.equal(response.status,200);
    assert.match(response.headers.get('cache-control'),/immutable/);
    assert.match(response.headers.get('content-type'),/javascript/);
    const data=Buffer.from(await response.arrayBuffer());
    assert.equal(data.length,chunk.size);
    assert.deepEqual(data,await readFile(join(assets,chunk.name)));
  }
  const css=await get('/static/'+manifest.css);
  assert.equal(css.status,200);
  assert.match(css.headers.get('content-type'),/text\/css/);
  const unknown=await get('/static/missing.js');
  assert.equal(unknown.status,404);
});
