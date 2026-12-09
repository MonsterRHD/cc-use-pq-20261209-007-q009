import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { start } from '../app.js';
import { monitor, startBrowser, viewport } from './profiling.js';
import { compile } from './compile.js';

const BUDGET_LIMIT = 13 * 1024; // 390px 冷默认入口 → 库存与保管 → 交接记录，累计脚本上限
const CLOCK = () => new Date('2026-12-09T20:30:00Z');

async function fetchJson(origin, method, path, body) {
  const res = await fetch(origin + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

async function setupScenario(origin) {
  let seq = 0;
  const request = (kind, tag) => 'HS-' + kind + '-' + tag.replace('TAG-', 'T') + '-' + (++seq);
  async function post(path, body) {
    const result = await fetchJson(origin, 'POST', path, body);
    assert.equal(result.status, 200, '场景准备失败 ' + path + ' ' + result.status + ' ' + JSON.stringify(result.data));
    return result.data;
  }
  // 1) 已正式退款并隔离的衣服；2) 验收不符、等顾客来拿；
  // 3) 收下且验收一致但尚未结算；4) 交接时有争议的衣服。
  const flow = async ({ sale = 'T-210', unit, tag, result, reference, move }) => {
    const opened = await post('/api/case', {
      actor: 'MEI', request: request('OPEN', tag), sale, unit,
      reason: 'wash', remedy: 'refund', note: '跨班交接场景',
    });
    const id = opened.claim.id;
    const received = await post('/api/case/' + id + '/receive', {
      actor: 'MEI', request: request('RECV', tag), expected: opened.claim.version,
      tag, result, note: '场景验收 ' + tag,
    });
    if (reference) {
      await post('/api/case/' + id + '/settle', {
        actor: 'QIN', request: request('SETTLE', tag), expected: received.claim.version,
        reference, note: '按单件实付退款',
      });
    }
    if (move) {
      await post('/api/custody/' + tag, {
        actor: 'XI', request: request('MOVE', tag), state: move.state, note: move.note,
      });
    }
    return id;
  };
  await flow({ unit: 'L1:1', tag: 'TAG-REF', result: 'verified', reference: 'PAY-REF',
    move: { state: 'quarantined', note: '已退款，入隔离柜' } });
  await flow({ unit: 'L1:2', tag: 'TAG-MIS', result: 'mismatch' });
  await flow({ unit: 'L1:3', tag: 'TAG-NEW', result: 'verified' });
  await flow({ sale: 'T-211', unit: 'L1:1', tag: 'TAG-DIS', result: 'verified' });
}

async function expectConflict(origin, method, path, body, code) {
  const result = await fetchJson(origin, method, path, body);
  assert.equal(result.status, 409, path + ' 应返回 409');
  assert.equal(result.data.code, code, path + ' 错误码应为 ' + code + '，实际 ' + result.data.code);
  return result.data;
}

async function snapshot(origin) {
  const [handovers, stock, a1, a3, payment, closeout] = await Promise.all([
    fetchJson(origin, 'GET', '/api/handovers'),
    fetchJson(origin, 'GET', '/api/stock'),
    fetchJson(origin, 'GET', '/api/case/A1'),
    fetchJson(origin, 'GET', '/api/case/A3'),
    fetchJson(origin, 'GET', '/api/payments/PAY-REF'),
    fetchJson(origin, 'GET', '/api/closeout?start=2026-12-09&end=2026-12-09'),
  ]);
  return {
    records: handovers.data.records,
    cabinet: handovers.data.cabinet.map(row => [row.tag, row.category, row.keeper]),
    items: stock.data.items.map(item => [item.tag, item.state, item.keeper ?? null, item.lastHandover ?? null]),
    a1: { status: a1.data.status, refund: a1.data.settlement?.value ?? null },
    a3: { status: a3.data.status, state: a3.data.custodyItem?.state ?? null },
    payment: { reference: payment.data.reference, kind: payment.data.kind, value: payment.data.value },
    totals: closeout.data.totals,
  };
}

async function run(browser, directory, mode, assets) {
  const database = join(directory, 'handover-' + mode + '.json');
  const { origin, server } = await start({ port: 0, database, assets, clock: CLOCK });
  const probe = await monitor(browser);
  const { page, ready, stats } = probe;
  const report = { mode };
  try {
    await setupScenario(origin);
    await page.goto(origin + (mode === 'single' ? '/?mode=single' : '/'));
    await ready('queue');
    report.cold = await stats();

    // 冷默认入口 → 普通库存与保管页面。
    await page.getByRole('link', { name: '库存与保管', exact: true }).click();
    await ready('stock');
    report.stock = await stats();
    for (const tag of ['TAG-REF', 'TAG-MIS', 'TAG-NEW', 'TAG-DIS']) {
      await page.getByText(tag, { exact: true }).first().waitFor();
    }
    await page.getByRole('row').filter({ hasText: 'TAG-REF' })
      .getByText('已隔离', { exact: true }).waitFor();
    assert.equal(report.stock.overflow, false, '390px 库存页不应横向溢出');

    // 库存页入口 → 跨班交接（加载交接分包）。
    await page.getByRole('link', { name: '办理跨班交接', exact: true }).click();
    await ready('handover');
    report.handover = await stats();
    assert.equal(report.handover.overflow, false, '390px 交接页不应横向溢出');
    await page.getByRole('heading', { name: /跨班实物交接/ }).waitFor();
    await page.getByText('还没有已完成的交接记录').waitFor();

    if (mode === 'default') {
      const resources = report.handover.resources;
      const transfer = report.handover.bytes;
      const body = resources.reduce((sum, item) => sum + item.body, 0);
      report.budget = {
        limit: BUDGET_LIMIT, transfer, body,
        transferKiB: Number((transfer / 1024).toFixed(2)),
        bodyKiB: Number((body / 1024).toFixed(2)),
        scripts: resources.map(item => ({ name: item.name.split('/').pop(), transfer: item.bytes, body: item.body })),
      };
      assert.equal(resources.length, 3, '冷路径应只加载入口、库存、交接三个脚本分包');
      assert.ok(transfer <= BUDGET_LIMIT,
        '390px 累计脚本传输 ' + transfer + ' B（' + (transfer / 1024).toFixed(2) + ' KiB）超过 13 KiB');
      assert.ok(body <= BUDGET_LIMIT, '累计脚本体 ' + body + ' B 超过 13 KiB');
    }

    // 逐件核对：TAG-REF / TAG-NEW 实际收到；TAG-MIS / TAG-DIS 尚未交到并指定保管人。
    await page.getByRole('textbox', { name: '交班人' }).fill('白班 · 周敏');
    await page.getByRole('textbox', { name: '接班人' }).fill('晚班 · 小夏');
    await page.getByRole('textbox', { name: '交接说明' }).fill('晚班接管暂存柜，逐件核对');
    await page.getByRole('combobox', { name: '核对结果 · TAG-REF' }).selectOption('received');
    await page.getByRole('combobox', { name: '核对结果 · TAG-MIS' }).selectOption('not-handed');
    await page.getByRole('combobox', { name: '核对结果 · TAG-NEW' }).selectOption('received');
    await page.getByRole('combobox', { name: '核对结果 · TAG-DIS' }).selectOption('not-handed');
    await page.getByRole('textbox', { name: '保管人 · TAG-MIS' }).fill('白班 · 周敏');
    await page.getByRole('textbox', { name: '保管人 · TAG-DIS' }).fill('白班 · 周敏（争议待裁）');
    await page.getByRole('textbox', { name: '逐件说明 · TAG-MIS' }).fill('验收不符，等顾客来取');
    await page.getByRole('textbox', { name: '逐件说明 · TAG-DIS' }).fill('归属争议，留原班保管');

    await page.getByRole('button', { name: '完成跨班交接' }).click();
    await page.getByRole('heading', { name: /交接单 H1/ }).waitFor();
    await ready('handover');
    assert.equal(await page.locator('.ho.received').count(), 2, '应有两件实际收到');
    assert.equal(await page.locator('.ho.not-handed').count(), 2, '应有两件尚未交到');
    const keepers = await page.locator('td strong.keeper').allInnerTexts();
    assert.ok(keepers.some(text => text === '晚班 · 小夏'), '实际收到件的保管人应为接班人');
    assert.equal(keepers.filter(text => text.startsWith('白班 · 周敏')).length, 2,
      '未交到的两件都要看得出由原班保管');

    // 交接记录列表可读，再进入 H1 明细。
    await page.getByRole('link', { name: '返回交接记录' }).click();
    await ready('handover');
    const recordsPanel = page.locator('section.panel').filter({ hasText: '已完成的交接记录' });
    await recordsPanel.getByRole('link', { name: 'H1', exact: true }).waitFor();
    await recordsPanel.getByRole('link', { name: 'H1', exact: true }).click();
    await page.getByRole('heading', { name: /交接单 H1/ }).waitFor();

    // 顾客来取尚未结算的 TAG-NEW（A3）：当前保管人终止办理并归还原物。
    await page.getByRole('link', { name: 'A3', exact: true }).click();
    await ready('case');
    await page.getByRole('button', { name: '终止办理并归还原物', exact: true }).waitFor();
    await page.getByRole('textbox', { name: '归还说明' }).fill('顾客凭小票取走尚未结算的原衣');
    await page.getByRole('button', { name: '终止办理并归还原物', exact: true }).click();
    await page.getByRole('button', { name: '终止办理并归还原物', exact: true }).waitFor({ state: 'detached' });
    await page.getByText('终止并归还', { exact: true }).waitFor();
    assert.equal(await page.locator('#counter[data-ready="case"]').count(), 1);

    // 验收不符的 TAG-MIS 仍走库存页原有的实物交接入口归还顾客。
    await page.getByRole('link', { name: '库存与保管', exact: true }).click();
    await ready('stock');
    const misRow = page.getByRole('row').filter({ hasText: 'TAG-MIS' });
    await misRow.getByText('办理交接', { exact: true }).click();
    await misRow.getByRole('textbox', { name: '实物交接说明' }).fill('验收不符原物交还顾客');
    await misRow.getByRole('button', { name: '确认交接' }).click();
    await misRow.getByText('已返还', { exact: true }).waitFor();
    const newRow = page.getByRole('row').filter({ hasText: 'TAG-NEW' });
    await newRow.getByText('已返还', { exact: true }).waitFor();
    assert.equal(await newRow.getByText('办理交接').count(), 0, '已归还的 TAG-NEW 不应再有旧交接入口');

    // 服务端守卫：旧入口/旧交接单不得再次交接同一件；退款件不得走终止归还。
    const a3Now = await fetchJson(origin, 'GET', '/api/case/A3');
    await expectConflict(origin, 'POST', '/api/case/A3/return',
      { actor: 'XI', request: 'GUARD-RET-A3', expected: a3Now.data.version, note: '重复终止' },
      'return-not-available');
    await expectConflict(origin, 'POST', '/api/custody/TAG-NEW',
      { actor: 'XI', request: 'GUARD-CUST-NEW', state: 'returned', note: '旧办理入口再次交接' },
      'custody-closed');
    await expectConflict(origin, 'POST', '/api/handovers',
      { actor: 'XI', request: 'GUARD-HO-NEW', fromClerk: '晚班 · 小夏', toClerk: '白班 · 周敏',
        note: '旧交接入口再交 TAG-NEW', lines: [ { tag: 'TAG-NEW', outcome: 'received' } ] },
      'item-left-cabinet');
    const a1Now = await fetchJson(origin, 'GET', '/api/case/A1');
    await expectConflict(origin, 'POST', '/api/case/A1/return',
      { actor: 'XI', request: 'GUARD-RET-REF', expected: a1Now.data.version, note: '退款品走终止归还' },
      'return-not-available');
    await expectConflict(origin, 'POST', '/api/case',
      { actor: 'MEI', request: 'GUARD-REAPPLY-REF', sale: 'T-210', unit: 'L1:1',
        reason: 'wash', remedy: 'refund', note: '退款后用原小票再申请' },
      'unit-claimed');

    // 资金结果与隔离状态可查。
    const payment = await fetchJson(origin, 'GET', '/api/payments/PAY-REF');
    assert.equal(payment.data.value, 6001);
    assert.equal(payment.data.kind, 'refund');
    const quarantined = await fetchJson(origin, 'GET', '/api/stock?state=quarantined');
    assert.ok(quarantined.data.items.some(item => item.tag === 'TAG-REF' && item.state === 'quarantined'));
    const closeout = await fetchJson(origin, 'GET', '/api/closeout?start=2026-12-09&end=2026-12-09');
    assert.deepEqual(closeout.data.totals, { cases: 1, refunds: 1, refunded: 6001, exchanges: 0 });
    const handovers = await fetchJson(origin, 'GET', '/api/handovers');
    assert.equal(handovers.data.records.length, 1);
    assert.deepEqual([handovers.data.records[0].received, handovers.data.records[0].notHanded], [2, 2]);

    report.snapshot = await snapshot(origin);
    if (probe.errors.length) throw new Error('浏览器页面错误：' + probe.errors.join(' / '));

    // 对照：未结算件终止归还后，该件位可重新办理；退款件已在上面被拒。
    const reopen = await fetchJson(origin, 'POST', '/api/case', {
      actor: 'MEI', request: 'UI-REOPEN-L3', sale: 'T-210', unit: 'L1:3',
      reason: 'wash', remedy: 'refund', note: '顾客改日重新办理',
    });
    assert.equal(reopen.status, 200);
    assert.equal(reopen.data.claim.id, 'A5');
  } finally {
    await probe.context.close();
    await new Promise(done => server.close(done));
  }
  return report;
}

const directory = await mkdtemp(join(tmpdir(), 'counter-handover-'));
let browser;
try {
  const assets = join(directory, 'assets');
  await compile(assets);
  browser = await startBrowser();
  const def = await run(browser, directory, 'default', assets);
  const single = await run(browser, directory, 'single', assets);
  assert.deepEqual(def.snapshot, single.snapshot, '分包与整包的交接业务结果必须一致');
  const summary = {
    browser: browser.version(), viewport,
    budget: def.budget,
    defaultMilestones: {
      queueBytes: def.cold.bytes,
      stockCumulative: def.stock.bytes,
      handoverCumulative: def.handover.bytes,
      overflow: [def.cold.overflow, def.stock.overflow, def.handover.overflow],
      layout: { queue: def.cold.layout, stock: def.stock.layout, handover: def.handover.layout },
    },
    parity: true,
    final: def.snapshot,
  };
  console.log(JSON.stringify(summary, null, 2));
  assert.ok(def.budget.transfer <= BUDGET_LIMIT, '累计脚本超过 13 KiB');
  console.log('\n[handover-acceptance] Chromium 核对通过：实际收到 2 件、尚未交到 2 件；' +
    '终止归还与旧入口拦截、退款保护、资金/隔离查询均符合预期；' +
    '390px 累计脚本 ' + def.budget.transferKiB + ' KiB ≤ 13 KiB。');
} finally {
  if (browser) await browser.close();
  await rm(directory, { recursive: true, force: true });
}
