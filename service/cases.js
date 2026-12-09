import { code, requireFact, choice, integer, words, reasons } from '../ledger/input.js';
import { purchaseOf, requireUnit, variantOf } from '../ledger/sales.js';
import { reserve, fulfill, shelfOf, activeHold } from '../ledger/shelf.js';
import { receiveItem } from './custody.js';
import { deadlines } from './eligibility.js';

const windowMs = 20 * 60 * 1000;
export const statuses = ['review','received','completed','rejected','cancelled'];

export function claimOf(data, id) {
  code(id, '售后');
  requireFact(data.claims[id], 'missing-claim', '没有该售后单', 404);
  return data.claims[id];
}

function checkoutTime(at) {
  return new Date(Date.parse(at) + windowMs).toISOString();
}

function record(claim, type, actor, note, at) {
  claim.events.push({ type, actor, note, at });
  claim.version++;
}

function checkVersion(claim, input) {
  const expected = integer(input.expected, '所见售后版本', 1);
  requireFact(expected === claim.version, 'case-changed', '售后已变更，请重新查看',
    409, { version: claim.version });
}

export function openClaim(data, input, now) {
  const receipt = purchaseOf(data, input.sale);
  const unit = requireUnit(data, receipt, input.unit);
  const reason = choice(input.reason, Object.keys(reasons), '售后原因');
  const limit = deadlines(receipt,now)[reason];
  requireFact(limit.phase==='open','out-of-window','已超出演示售后办理期限',409,limit);
  const remedy = choice(input.remedy, ['exchange','refund'], '办理方式');
  const replacement = remedy === 'exchange' ? reserve(data, unit.variant, input.replacement, now) : null;
  const id = 'A' + data.next++;
  const note = words(input.note, '办理说明');
  const claim = {
    id, sale: receipt.id, store: receipt.store, unit: unit.id, variant: unit.variant,
    paid: unit.paid, reason, remedy, replacement, status: 'review',
    until: replacement ? checkoutTime(now) : null, custody: null,
    settlement: null, events: [], version: 0,
  };
  record(claim, 'opened', input.actor, note, now);
  data.claims[id] = claim;
  return claim;
}

export function checkItem(data, claim, input, now) {
  checkVersion(claim, input);
  requireFact(claim.status === 'review', 'not-review', '当前售后不能重复验收', 409);
  const item = receiveItem(data, claim, input, now);
  claim.custody = item.tag;
  claim.status = item.result === 'verified' ? 'received' : 'rejected';
  record(claim, item.result, input.actor, item.note, now);
  return claim;
}

export function closeClaim(data, claim, input, now) {
  checkVersion(claim, input);
  requireFact(claim.status === 'received', 'need-receipt', '实物必须一致且已验收，才能结算', 409);
  const reference = code(input.reference, '结算凭证');
  requireFact(!Object.values(data.claims).some(other => other.settlement?.reference === reference),
    'duplicate-settlement', '结算凭证已使用', 409);
  const note = words(input.note, '结算说明');
  if (claim.remedy === 'exchange') fulfill(data, claim, now);
  claim.settlement = {
    reference, serial:data.serial + 1, kind: claim.remedy, value: claim.remedy === 'refund' ? claim.paid : 0,
    replacement: claim.replacement, original: claim.variant, paid: claim.paid, at: now,
    tag: claim.custody, unit: claim.unit, sale: claim.sale, actor: input.actor,
  };
  claim.status = 'completed';
  record(claim, 'settled', input.actor, note, now);
  return claim;
}

export function cancelClaim(claim, input, now) {
  checkVersion(claim, input);
  requireFact(['review','received'].includes(claim.status),
    'case-closed', '该售后已结束，不能取消', 409);
  claim.status = 'cancelled';
  record(claim, 'cancelled', input.actor, words(input.note, '取消说明'), now);
  return claim;
}

// 跨班交接后，当前保管人对“收下但未结算”的原衣终止办理并当场归还原物。
// 已正式结算（尤其已退款）的案件不走这条路，退款隔离品继续可查、不可借此复活权益。
export function terminateReturn(data, claim, input, now) {
  checkVersion(claim, input);
  requireFact(claim.status === 'received', 'return-not-available',
    claim.status === 'completed'
      ? (claim.settlement?.kind === 'refund'
        ? '该件已正式退款并隔离，不能按终止归还路径退回或重新申请'
        : '该售后已正式结算，不能终止归还')
      : '只有已收下、尚未结算的原衣可由当前保管人终止并归还', 409,
    { status: claim.status });
  const item = claim.custody ? data.custody[claim.custody] : null;
  requireFact(item && item.state === 'at-counter', 'item-not-holding',
    '原物已不在柜台保管，不能再次归还', 409);
  const note = words(input.note, '归还说明');
  claim.status = 'cancelled';
  record(claim, 'terminated-return', input.actor, note, now);
  item.state = 'returned';
  item.changes.push({ at: now, state: 'returned', note, actor: input.actor, kind: 'terminate-return' });
  item.returnedAt = now;
  return claim;
}

export function claimView(data, claim, now) {
  return {
    ...claim, title: variantOf(data, claim.variant).title, reasonText: reasons[claim.reason],
    custodyItem: claim.custody ? data.custody[claim.custody] : null,
    hold: claim.replacement ? {
      active: activeHold(claim, now), until: claim.until, shelf: shelfOf(data, claim.replacement, now),
    } : null,
  };
}
