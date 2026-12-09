import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { start } from '../app.js';
import { monitor, startBrowser, viewport, network } from './profiling.js';
import { compile } from './compile.js';

async function run(browser, directory, mode, assets) {
  const database = join(directory,mode+'.json');
  const { origin,server } = await start({ port:0,database,assets,clock:() => new Date('2026-12-09T04:00:00Z') });
  const probe = await monitor(browser);
  const { page,ready,stats } = probe;
  const marks = {};
  try {
    await page.goto(origin+'/?mode='+mode);
    await ready('queue');
    marks.queue = await stats();
    await page.getByRole('link',{ name:'T-210',exact:true }).click();
    await ready('sale');
    marks.sale = await stats();
    await page.getByRole('combobox',{ name:'办理方式',exact:true }).selectOption('exchange');
    await page.getByRole('combobox',{ name:'换货规格',exact:true }).selectOption('YS-80');
    await page.getByRole('textbox',{ name:'申请说明' }).fill('洗后发现问题');
    await page.getByRole('button',{ name:'登记售后' }).click();
    await ready('case');
    marks.claim = await stats();
    await page.getByRole('textbox',{ name:'保管签' }).fill('TAG-01');
    await page.getByRole('textbox',{ name:'验收说明' }).fill('小票与实物一致');
    await page.getByRole('button',{ name:'登记验收' }).click();
    await page.getByText('已验待结',{ exact:true }).waitFor();
    await ready('case');
    await page.getByRole('textbox',{ name:'结算号' }).fill('PAY-01');
    await page.getByRole('textbox',{ name:'结算说明' }).fill('确认交出新规格');
    await page.getByRole('button',{ name:'确认结算' }).click();
    await page.getByRole('link',{ name:'PAY-01',exact:true }).waitFor();
    await page.getByRole('link',{ name:'PAY-01',exact:true }).click();
    await ready('payments');
    marks.payment = await stats();
    await page.getByRole('link',{ name:'库存与保管',exact:true }).click();
    await ready('stock');
    const row = page.getByRole('row').filter({ hasText:'TAG-01' });
    await row.getByText('办理交接',{exact:true}).click();
    await row.getByRole('textbox',{ name:'实物交接说明' }).fill('移入退回品隔离柜');
    await row.getByRole('button',{ name:'确认交接' }).click();
    await row.getByText('已隔离',{exact:true}).waitFor();
    await ready('stock');
    marks.stock = await stats();
    await page.getByRole('link',{ name:'柜台',exact:true }).click();
    await ready('queue');
    await page.getByRole('link',{ name:'T-210',exact:true }).click();
    await ready('sale');
    await page.getByRole('combobox',{ name:'单件' }).selectOption('L1:2');
    await page.getByRole('textbox',{ name:'申请说明' }).fill('另一件退回');
    await page.getByRole('button',{ name:'登记售后' }).click();
    await ready('case');
    await page.getByRole('textbox',{ name:'保管签' }).fill('TAG-02');
    await page.getByRole('textbox',{ name:'验收说明' }).fill('复核原件无误');
    await page.getByRole('button',{ name:'登记验收' }).click();
    await page.getByText('已验待结',{ exact:true }).waitFor();
    await page.getByRole('textbox',{ name:'结算号' }).fill('PAY-02');
    await page.getByRole('textbox',{ name:'结算说明' }).fill('按单件实付退款');
    await page.getByRole('button',{ name:'确认结算' }).click();
    await page.getByRole('link',{ name:'PAY-02',exact:true }).waitFor();
    await page.getByRole('link',{ name:'对账',exact:true }).click();
    await ready('closeout');
    marks.closeout = await stats();
    assert.equal(await page.getByRole('link',{ name:'PAY-02',exact:true }).count(),1);
    const result = await page.evaluate(async () => {
      const get = async path => (await fetch(path)).json();
      const [receipt,credit,stock,shelf,recon] = await Promise.all([
        get('/api/sale/T-210'),get('/api/payments/PAY-01'),get('/api/stock'),get('/api/stock/YS-80'),get('/api/closeout'),
      ]);
      return { receipt:receipt.units,credit,stock:stock.items,shelf,recon };
    });
    assert.equal(result.receipt[0].eligible,false);
    assert.equal(result.credit.replacement,'YS-80');
    assert.equal(result.stock.find(item=>item.tag==='TAG-01').state,'quarantined');
    assert.deepEqual(result.recon.totals,{ cases:2,refunds:1,refunded:6000,exchanges:1 });
    assert.deepEqual([result.shelf.stock,result.shelf.held,result.shelf.available],[0,0,0]);
    return { marks,result };
  } finally {
    await probe.context.close();
    await new Promise(done=>server.close(done));
  }
}

const directory = await mkdtemp(join(tmpdir(),'junior-garment-'));
let browser;
try {
  const assets = join(directory,'assets');
  await compile(assets);
  browser = await startBrowser();
  const split = await run(browser,directory,'default',assets);
  const single = await run(browser,directory,'single',assets);
  assert.deepEqual(split.result,single.result);
  assert.ok(split.marks.queue.bytes < single.marks.queue.bytes * 0.6);
  assert.ok(split.marks.sale.bytes > split.marks.queue.bytes);
  assert.ok(split.marks.stock.bytes > split.marks.claim.bytes);
  for (const observation of [split,single]) {
    assert.ok(Object.values(observation.marks).every(phase=>!phase.overflow && phase.bytes>0));
  }
  console.log(JSON.stringify({ browser:browser.version(),viewport,network,default:split.marks,single:single.marks,
    reduction:1-split.marks.queue.bytes/single.marks.queue.bytes,
    business:{ equivalent:true,settlement:split.result.credit,shelf:split.result.shelf,custody:split.result.stock,closeout:split.result.recon.totals },
  },null,2));
} finally {
  if (browser) await browser.close();
  await rm(directory,{ recursive:true,force:true });
}
