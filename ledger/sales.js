import { code, words, integer, markedDate, requireFact } from './input.js';

export function variantOf(data, id) {
  code(id, '商品');
  const selected = data.variants[id];
  requireFact(selected, 'missing-variant', '商品型号不存在', 404);
  return selected;
}

export function purchaseOf(data, id) {
  code(id, '小票');
  const receipt = data.sales[id];
  requireFact(receipt, 'missing-sale', '未查到此小票', 404);
  return receipt;
}

export function addSale(data, input) {
  const id = code(input.id, '小票');
  requireFact(!data.sales[id], 'duplicate-sale', '小票已经登记', 409);
  const store = words(input.store, '购买店', 48);
  const sold = markedDate(input.sold);
  requireFact(Array.isArray(input.lines) && input.lines.length >= 1 && input.lines.length <= 20,
    'invalid-lines', '小票须有 1 到 20 行商品');
  const ids = new Set();
  const counts = [];
  const lines = input.lines.map(line => {
    requireFact(line && typeof line === 'object', 'invalid-line', '小票商品行无效');
    const tag = code(line.id, '小票行');
    requireFact(!ids.has(tag), 'duplicate-line', '小票商品行重复');
    ids.add(tag);
    const variant = variantOf(data, line.variant);
    const quantity = integer(line.quantity, '购买件数', 1, 30);
    const paid = integer(line.paid, '该行实付分', 1, 3_000_000);
    counts.push(quantity);
    return { id: tag, variant: variant.id, quantity, paid };
  });
  requireFact(counts.reduce((sum, count) => sum + count, 0) <= 120,
    'receipt-limit', '单张演示小票最多登记 120 件');
  const receipt = { id, store, sold, lines };
  data.sales[id] = receipt;
  return receipt;
}

export function saleUnits(receipt) {
  return receipt.lines.flatMap(line => {
    const share = Math.floor(line.paid / line.quantity);
    const remainder = line.paid % line.quantity;
    return Array.from({ length: line.quantity }, (_, index) => ({
      id: line.id + ':' + (index + 1), line: line.id, variant: line.variant,
      paid: share + Number(index < remainder),
    }));
  });
}

export function remainingClaim(data, sale, unit) {
  return Object.values(data.claims).find(claim => claim.sale === sale && claim.unit === unit
    && (['review','received','completed'].includes(claim.status)
      || data.custody[claim.custody]?.state === 'at-counter'));
}

export function eligibleUnits(data, id) {
  const receipt = purchaseOf(data, id);
  return saleUnits(receipt).map(unit => {
    const existing = remainingClaim(data, id, unit.id);
    return { ...unit, title: variantOf(data, unit.variant).title,
      claim: existing?.id ?? null, eligible: !existing };
  });
}

export function requireUnit(data, receipt, unitId) {
  const selected = saleUnits(receipt).find(unit => unit.id === unitId);
  requireFact(selected, 'missing-unit', '此件商品不在小票上', 404);
  requireFact(!remainingClaim(data, receipt.id, selected.id),
    'unit-claimed', '此件已经在办或完成售后', 409);
  return selected;
}

export function saleTotal(receipt) {
  return receipt.lines.reduce((value, row) => value + row.paid, 0);
}
