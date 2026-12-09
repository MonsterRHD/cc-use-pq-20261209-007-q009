import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { Ledger } from '../ledger/register.js';
import { Counter } from '../service/counter.js';
import { setup, epoch, open, receive, settle } from './helpers.js';

// 柜内四类实物：已退款隔离、验收不符待取、收下未结算、争议件。
function scenario(desk) {
  settle(desk, receive(desk, open(desk, 'OPEN-REF', { unit: 'L1:1' }), 'TAG-REF'), 'PAY-REF');
  desk.custody('TAG-REF', { actor: 'XI', request: 'MOVE-REF', state: 'quarantined', note: '退款入隔离柜' });
  receive(desk, open(desk, 'OPEN-MIS', { unit: 'L1:2' }), 'TAG-MIS', 'mismatch', { request: 'R-MIS' });
  receive(desk, open(desk, 'OPEN-NEW', { unit: 'L1:3' }), 'TAG-NEW', 'verified', { request: 'R-NEW' });
  receive(desk, open(desk, 'OPEN-DIS', { sale: 'T-211', unit: 'L1:1', reason: 'wash' }),
    'TAG-DIS', 'verified', { request: 'R-DIS' });
}

const body = (lines, extra = {}) => ({
  actor: 'XI', request: 'HO-1', fromClerk: '白班 · 周敏', toClerk: '晚班 · 小夏',
  note: '晚班接管暂存柜，逐件核对', lines, ...extra,
});
const line = (tag, outcome, custodian = '', note = '') => ({ tag, outcome, custodian, note });
const allLines = () => [
  line('TAG-REF', 'received'),
  line('TAG-MIS', 'not-handed', '白班 · 周敏', '验收不符，等顾客来取'),
  line('TAG-NEW', 'received'),
  line('TAG-DIS', 'not-handed', '白班 · 周敏', '归属有争议，留原班保管'),
];

test('跨班交接逐件记录实际收到与未交到，并标明每件保管人', t => {
  const { desk, file, clock } = setup(t);
  scenario(desk);
  const result = desk.handoverEntry(body(allLines()));
  assert.equal(result.replay, false);
  assert.equal(result.handover.id, 'H1');
  assert.deepEqual(result.handover.counts, { total: 4, received: 2, 'not-handed': 2 });
  assert.equal(result.handover.lines[0].category, 'refunded');

  const board = desk.handovers();
  assert.equal(board.records.length, 1);
  assert.deepEqual([board.records[0].received, board.records[0].notHanded], [2, 2]);
  const categories = Object.fromEntries(board.cabinet.map(row => [row.tag, row.category]));
  assert.deepEqual(categories, {
    'TAG-REF': 'refunded', 'TAG-MIS': 'mismatch', 'TAG-NEW': 'unsettled', 'TAG-DIS': 'unsettled',
  });
  const stock = Object.fromEntries(desk.stock().items.map(item => [item.tag, item]));
  assert.equal(stock['TAG-NEW'].keeper, '晚班 · 小夏');
  assert.equal(stock['TAG-REF'].keeper, '晚班 · 小夏');
  assert.equal(stock['TAG-MIS'].keeper, '白班 · 周敏');
  assert.equal(stock['TAG-DIS'].lastHandover, 'H1');

  const h1 = desk.handover('H1');
  const refLine = h1.lines.find(row => row.tag === 'TAG-REF');
  assert.equal(refLine.refund, 6001);
  assert.equal(refLine.reference, 'PAY-REF');
  assert.equal(refLine.outcomeText, '接班人已实际收到');
  const dispute = h1.lines.find(row => row.tag === 'TAG-DIS');
  assert.equal(dispute.outcomeText, '实物尚未交到接班人');
  assert.equal(dispute.custodian, '白班 · 周敏');
  assert.throws(() => desk.handover('H2'), { code: 'missing-handover' });

  // 重启后交接记录与保管人链接通过严格校验。
  const reopened = new Counter(new Ledger(file, { clock }));
  assert.deepEqual(reopened.handovers().records, board.records);
  assert.equal(reopened.handover('H1').counts['not-handed'], 2);
  assert.equal(reopened.stock().items.find(i => i.tag === 'TAG-DIS').keeper, '白班 · 周敏');
});

test('交接必须覆盖柜内全部实物，拒绝重复、离柜、缺保管人与同班交接', t => {
  const { desk } = setup(t);
  scenario(desk);
  assert.throws(() => desk.handoverEntry(body(allLines().slice(0, 3), { request: 'HO-PART' })),
    { code: 'handover-incomplete' });
  assert.throws(() => desk.handoverEntry(body([...allLines(), line('TAG-NEW', 'received')], { request: 'HO-DUP' })),
    { code: 'duplicate-handover-line' });
  assert.throws(() => desk.handoverEntry(body([line('TAG-NOPE', 'received')], { request: 'HO-UNKNOWN' })),
    { code: 'item-left-cabinet' });
  assert.throws(() => desk.handoverEntry(body([
    line('TAG-REF', 'received'), line('TAG-MIS', 'not-handed', ' '),
    line('TAG-NEW', 'received'), line('TAG-DIS', 'not-handed', '白班 · 周敏'),
  ], { request: 'HO-KEEPER' })), { code: 'invalid-text' });
  assert.throws(() => desk.handoverEntry(body(allLines(), { request: 'HO-SAME', toClerk: '白班 · 周敏' })),
    { code: 'same-shift' });
  assert.throws(() => desk.handoverEntry(body(allLines(), { request: 'HO-ROLE', actor: 'MEI' })),
    { code: 'wrong-desk' });

  // 已由旧入口返还的实物不能再进交接单。
  desk.custody('TAG-MIS', { actor: 'XI', request: 'MOVE-MIS', state: 'returned', note: '顾客取走不符衣物' });
  assert.throws(() => desk.handoverEntry(body(allLines(), { request: 'HO-AFTER-RETURN' })),
    { code: 'item-left-cabinet' });
  assert.equal(desk.handovers().records.length, 0);
});

test('交接回执按岗位、流水与输入幂等，换输入或换岗位冲突', t => {
  const { desk } = setup(t);
  scenario(desk);
  const first = desk.handoverEntry(body(allLines()));
  assert.equal(first.serial, 11); // 4 件实物的开案/验收/结算/隔离共 10 次办理 + 交接
  const replay = desk.handoverEntry(body(allLines()));
  assert.equal(replay.replay, true);
  assert.equal(replay.serial, 11);
  assert.deepEqual(replay.handover, first.handover);
  assert.throws(() => desk.handoverEntry(body(allLines(), { note: '另一次交接' })),
    { code: 'different-request' });
});

test('当前保管人可终止未结算原衣并归还原物，旧入口不能再次交接同一件', t => {
  const { desk, file, clock } = setup(t);
  scenario(desk);
  desk.handoverEntry(body(allLines())); // TAG-NEW 由晚班·小夏实际收到
  const before = desk.case('A3');
  assert.equal(before.status, 'received');
  assert.equal(before.custodyItem.keeper, '晚班 · 小夏');

  const returned = desk.returnCase('A3', {
    actor: 'XI', request: 'RET-NEW', expected: before.version, note: '顾客来取未结算原衣',
  });
  assert.equal(returned.claim.status, 'cancelled');
  assert.equal(returned.claim.events.at(-1).type, 'terminated-return');
  assert.equal(returned.item.state, 'returned');
  assert.equal(returned.item.changes.at(-1).kind, 'terminate-return');

  // 旧版本提交被版本锁拒绝；新版本再次办理被状态拒绝。
  assert.throws(() => desk.returnCase('A3', {
    actor: 'XI', request: 'RET-STALE', expected: before.version, note: '旧入口重复提交',
  }), { code: 'case-changed' });
  const after = desk.case('A3');
  assert.throws(() => desk.returnCase('A3', {
    actor: 'XI', request: 'RET-AGAIN', expected: after.version, note: '再次归还',
  }), { code: 'return-not-available' });

  // 原班旧的单件交接入口对已返还实物关闭。
  assert.throws(() => desk.custody('TAG-NEW', {
    actor: 'XI', request: 'OLD-MOVE-NEW', state: 'returned', note: '旧办理入口再交接',
  }), { code: 'custody-closed' });
  // 新的跨班交接单也不能把已离柜的同一件再交一次。
  assert.throws(() => desk.handoverEntry(body([line('TAG-NEW', 'received')], {
    request: 'HO-2', fromClerk: '晚班 · 小夏', toClerk: '白班 · 周敏', note: '下一班',
  })), { code: 'item-left-cabinet' });

  // 原回执可重放；重启后状态保持。
  const replay = desk.returnCase('A3', {
    actor: 'XI', request: 'RET-NEW', expected: before.version, note: '顾客来取未结算原衣',
  });
  assert.equal(replay.replay, true);
  const reopened = new Counter(new Ledger(file, { clock }));
  assert.equal(reopened.case('A3').status, 'cancelled');
  assert.equal(reopened.stock('returned').items.some(i => i.tag === 'TAG-NEW'), true);

  // 未结算件归还后，该件位按既有约定可重新办理；退款件则永不释放。
  assert.equal(reopened.sale('T-210').units.find(u => u.id === 'L1:3').eligible, true);
  const again = reopened.claimEntry({
    actor: 'MEI', request: 'RE-OPEN-L3', sale: 'T-210', unit: 'L1:3',
    reason: 'wash', remedy: 'refund', note: '顾客改日再办',
  });
  assert.equal(again.claim.id, 'A5');
});

test('已正式退款隔离的商品不能走终止归还，资金与隔离状态始终可查', t => {
  const { desk } = setup(t);
  scenario(desk);
  const refundedCase = desk.case('A1');
  assert.equal(refundedCase.status, 'completed');
  assert.equal(refundedCase.settlement.value, 6001);

  assert.throws(() => desk.returnCase('A1', {
    actor: 'XI', request: 'RET-REF', expected: refundedCase.version, note: '试图归还退款品',
  }), { code: 'return-not-available' });
  assert.throws(() => desk.custody('TAG-REF', {
    actor: 'XI', request: 'OLD-MOVE-REF', state: 'returned', note: '试图把退款隔离品退回',
  }), { code: 'custody-closed' });
  assert.throws(() => desk.claimEntry({
    actor: 'MEI', request: 'RE-APPLY-L1', sale: 'T-210', unit: 'L1:1',
    reason: 'wash', remedy: 'refund', note: '用原小票再次申请',
  }), { code: 'unit-claimed' });

  const payment = desk.lookupPayment('PAY-REF');
  assert.equal(payment.value, 6001);
  assert.equal(payment.kind, 'refund');
  assert.equal(desk.stock('quarantined').items[0].tag, 'TAG-REF');
  const closeout = desk.closeout('2026-12-09', '2026-12-09');
  assert.deepEqual(closeout.totals, { cases: 1, refunds: 1, refunded: 6001, exchanges: 0 });
  assert.ok(closeout.payments.some(row => row.reference === 'PAY-REF' && row.tag === 'TAG-REF'));
});

test('交接记录中的保管人链接被档案校验严格核对', t => {
  const { desk, file } = setup(t);
  scenario(desk);
  desk.handoverEntry(body(allLines()));
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const tampered = structuredClone(raw);
  tampered.handovers[0].lines[1].custodian = '冒名保管人';
  writeFileSync(file, JSON.stringify(tampered));
  assert.throws(() => new Ledger(file, { clock: () => new Date(epoch) }), { code: 'ledger' });
});
