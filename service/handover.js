import { choice, words, code, requireFact } from '../ledger/input.js';
import { variantOf } from '../ledger/sales.js';

export const HANDOVER_OUTCOMES = {
  received: '接班人已实际收到',
  'not-handed': '实物尚未交到接班人',
};

export const CATEGORIES = {
  refunded: '已退款隔离品',
  exchange: '换货旧衣隔离',
  mismatch: '验收不符待顾客取',
  unsettled: '收下未结算',
  cancelled: '取消待归还',
  other: '柜内其他实物',
};

export function categoryOf(data, item, claim) {
  if (item.state === 'quarantined') {
    return claim?.settlement?.kind === 'refund' ? 'refunded' : 'exchange';
  }
  if (item.result === 'mismatch' || claim?.status === 'rejected') return 'mismatch';
  if (claim?.status === 'received') return 'unsettled';
  if (claim?.status === 'cancelled') return 'cancelled';
  return 'other';
}

export function cabinetRow(data, item) {
  const claim = data.claims[item.claim] ?? null;
  const category = categoryOf(data, item, claim);
  const payment = claim?.settlement ?? null;
  return {
    tag: item.tag, claim: item.claim, sale: item.sale, unit: item.unit, variant: item.variant,
    title: variantOf(data, item.variant).title, result: item.result, state: item.state,
    category, categoryText: CATEGORIES[category], claimStatus: claim?.status ?? null,
    keeper: item.keeper ?? null, lastHandover: item.lastHandover ?? null,
    refund: payment?.kind === 'refund' ? payment.value : 0,
    reference: payment?.reference ?? null, settled: Boolean(payment),
    at: item.at, note: item.note,
  };
}

// 暂存柜（含隔离区）内仍在柜台的全部实物；已返还顾客的不再在柜。
export function cabinet(data) {
  return Object.values(data.custody)
    .filter(item => item.state !== 'returned')
    .sort((a, b) => b.at.localeCompare(a.at) || a.tag.localeCompare(b.tag))
    .map(item => cabinetRow(data, item));
}

export function handoverOf(data, id) {
  code(id, '交接单');
  const handover = data.handovers.find(row => row.id === id);
  requireFact(handover, 'missing-handover', '没有该跨班交接记录', 404);
  return handover;
}

export function handoverView(data, handover) {
  const lines = handover.lines.map(line => ({
    ...line,
    outcomeText: HANDOVER_OUTCOMES[line.outcome],
    categoryText: CATEGORIES[line.category] ?? line.category,
  }));
  const counts = { total: lines.length, received: 0, 'not-handed': 0 };
  for (const line of lines) counts[line.outcome] += 1;
  return { ...handover, lines, counts };
}

export function handoverSummary(handover) {
  return {
    id: handover.id, fromClerk: handover.fromClerk, toClerk: handover.toClerk,
    at: handover.closedAt, note: handover.note, total: handover.lines.length,
    received: handover.lines.filter(line => line.outcome === 'received').length,
    notHanded: handover.lines.filter(line => line.outcome === 'not-handed').length,
  };
}

export function handoverBoard(data) {
  return {
    records: data.handovers.slice().reverse().map(handoverSummary),
    cabinet: cabinet(data), serial: data.serial,
  };
}

function optionalNote(value) {
  return typeof value === 'string' ? value.trim().slice(0, 180) : '';
}

export function createHandover(data, input, now) {
  const fromClerk = words(input.fromClerk, '交班人', 40);
  const toClerk = words(input.toClerk, '接班人', 40);
  requireFact(fromClerk !== toClerk, 'same-shift', '交班人与接班人须为不同的保管人员', 422);
  const note = words(input.note, '交接总说明', 180);
  const rows = input.lines;
  requireFact(Array.isArray(rows) && rows.length >= 1 && rows.length <= 200,
    'invalid-lines', '交接须逐件列出暂存柜实物', 422);

  const live = cabinet(data);
  const liveByTag = new Map(live.map(row => [row.tag, row]));
  const seen = new Set();
  const lines = [];
  for (const raw of rows) {
    requireFact(raw && typeof raw === 'object', 'invalid-line', '交接明细无效', 422);
    const tag = code(raw.tag, '保管签');
    requireFact(!seen.has(tag), 'duplicate-handover-line', '同一件实物在本次交接中重复核对：' + tag, 422);
    seen.add(tag);
    const row = liveByTag.get(tag);
    requireFact(row, 'item-left-cabinet',
      '保管签 ' + tag + ' 的实物已不在暂存柜，旧入口不能再次交接同一件', 409);
    const outcome = choice(raw.outcome, Object.keys(HANDOVER_OUTCOMES), '逐件核对结果');
    const custodian = outcome === 'received'
      ? toClerk
      : words(raw.custodian, '争议衣物保管人', 40);
    lines.push({
      tag, claim: row.claim, sale: row.sale, unit: row.unit, variant: row.variant,
      title: row.title, category: row.category, state: row.state, result: row.result,
      outcome, custodian, note: optionalNote(raw.note), at: now,
      claimStatus: row.claimStatus, refund: row.refund, reference: row.reference,
    });
  }
  const missing = live.filter(row => !seen.has(row.tag)).map(row => row.tag);
  requireFact(missing.length === 0, 'handover-incomplete',
    '交接须逐件覆盖柜内全部实物，尚缺：' + missing.join('、'), 409, { missing });

  const id = 'H' + data.handoverSeq;
  data.handoverSeq += 1;
  const handover = {
    id, status: 'closed', fromClerk, toClerk, note,
    openedAt: now, closedAt: now, lines,
  };
  data.handovers.push(handover);
  for (const line of lines) {
    const item = data.custody[line.tag];
    item.keeper = line.custodian;
    item.keeperAt = now;
    item.lastHandover = id;
  }
  return handover;
}
