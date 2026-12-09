import { integer, requireFact, words } from './input.js';
import { variantOf } from './sales.js';

export function activeHold(claim, now) {
  return claim.remedy === 'exchange' && ['review','received'].includes(claim.status) && claim.until > now;
}

export function shelfOf(data, id, now) {
  const variant = variantOf(data, id);
  const held = Object.values(data.claims).filter(claim => claim.replacement === id && activeHold(claim, now)).length;
  const available = variant.stock - held;
  requireFact(available >= 0, 'negative-stock', '库存数据与现有预留不一致', 500);
  return { id, title: variant.title, family: variant.family, size: variant.size, color: variant.color,
    stock: variant.stock, held, available };
}

export function alternatives(data, source, now) {
  const origin = variantOf(data, source);
  return Object.values(data.variants).filter(item => item.family === origin.family)
    .map(item => shelfOf(data, item.id, now));
}

export function reserve(data, source, target, now) {
  const purchased = variantOf(data, source);
  const next = variantOf(data, target);
  requireFact(purchased.family === next.family, 'different-family', '只可换同款其它规格');
  const shelf = shelfOf(data, target, now);
  requireFact(shelf.available > 0, 'no-stock', '该规格已无可预留库存', 409, shelf);
  return next.id;
}

export function fulfill(data, claim, now) {
  const shelf = shelfOf(data, claim.replacement, now);
  if (!activeHold(claim, now)) {
    requireFact(shelf.available > 0, 'hold-expired', '预留过期且没有可用库存，请先重新确认',
      409, shelf);
  }
  requireFact(shelf.stock > 0, 'no-stock', '没有可交接的换货商品', 409, shelf);
  data.variants[claim.replacement].stock -= 1;
  return shelf;
}

export function adjustStock(data, input, now) {
  const shelf = shelfOf(data, input.variant, now);
  const expected = integer(input.expected, '原库存');
  requireFact(shelf.stock === expected, 'inventory-changed', '货架库存已变更', 409, shelf);
  const counted = integer(input.counted, '实有库存', 0, 10000);
  requireFact(counted >= shelf.held, 'protected-holds', '盘点少于在途已预留件数', 409, shelf);
  const note = words(input.note, '盘点依据');
  requireFact(counted !== expected, 'no-change', '实有数量未发生变化', 409);
  data.variants[input.variant].stock = counted;
  const movement = { serial:data.serial + 1, variant: input.variant, before: expected, after: counted, note, at: now };
  data.counts.push(movement);
  return movement;
}
