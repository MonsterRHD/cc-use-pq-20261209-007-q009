import { choice, words, code, requireFact } from '../ledger/input.js';

const conditions = { verified: '实物一致', mismatch: '实物不符' };

export function receiveItem(data, claim, input, now) {
  const tag = code(input.tag, '保管签');
  const result = choice(input.result, Object.keys(conditions), '收货结果');
  const note = words(input.note, '查验说明');
  requireFact(!data.custody[tag], 'duplicate-tag', '保管签已对应另一件实物', 409);
  const item = {
    tag, claim: claim.id, sale: claim.sale, unit: claim.unit, variant: claim.variant,
    result, label: conditions[result], note, at: now, state: 'at-counter', changes: [],
  };
  data.custody[tag] = item;
  return item;
}

export function changeCustody(data, tag, input, now) {
  code(tag, '保管签');
  const item = data.custody[tag];
  requireFact(item, 'missing-tag', '未查到该实物保管签', 404);
  requireFact(item.state === 'at-counter', 'custody-closed', '实物已经完成交接', 409);
  const claim = data.claims[item.claim];
  const next = choice(input.state, ['quarantined','returned'], '实物交接结果');
  const expected = item.result === 'verified' && claim.status === 'completed' ? 'quarantined' : 'returned';
  requireFact(['completed','rejected','cancelled'].includes(claim.status) && next === expected,
    'wrong-custody', '仍在办理或实物交接类型与案件不相符', 409);
  const change = { at: now, state: next, note: words(input.note, '交接说明') };
  item.state = next;
  item.changes.push(change);
  return item;
}

export function custodyReport(data, status = null) {
  return Object.values(data.custody).filter(item => !status || item.state === status)
    .sort((a, b) => b.at.localeCompare(a.at) || a.tag.localeCompare(b.tag));
}
