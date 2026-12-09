import { markedDate, requireFact, code } from '../ledger/input.js';
import { variantOf } from '../ledger/sales.js';
import { shelfOf } from '../ledger/shelf.js';
import { checkoutLines } from './activity.js';

function period(start, end) {
  if (start) markedDate(start);
  if (end) markedDate(end);
  requireFact(!start || !end || start <= end, 'invalid-interval', '起始日不能晚于结束日');
  return { start, end };
}

function within(date, bounds) {
  return (!bounds.start || date >= bounds.start) && (!bounds.end || date <= bounds.end);
}

function totals() {
  return { cases:0, refunds:0, refunded:0, exchanges:0 };
}

function accumulate(target, row) {
  target.cases++;
  if (row.kind === 'refund') {
    target.refunds++;
    target.refunded += row.value;
  } else target.exchanges++;
}

export function closeout(data, start, end) {
  const bounds = period(start, end);
  const issueDates = new Map();
  const all = totals();
  const rows = [];
  for (const receipt of checkoutLines(data)) {
    const day = receipt.at.slice(0,10);
    if (!within(day,bounds)) continue;
    const source = data.sales[receipt.sale];
    const selected = { ...receipt, day, store:source.store, purchased:source.sold };
    rows.push(selected);
    if (!issueDates.has(day)) issueDates.set(day, new Map());
    const stores = issueDates.get(day);
    if (!stores.has(source.store)) stores.set(source.store, totals());
    accumulate(stores.get(source.store), selected);
    accumulate(all, selected);
  }
  const days = Array.from(issueDates, ([day,stores]) => ({
    day,
    stores:Array.from(stores, ([store,numbers]) => ({ store, ...numbers }))
      .sort((a,b)=>a.store.localeCompare(b.store)),
  }));
  return { bounds, days, totals:all, payments:rows };
}

export function shelfJournal(data, variant, now) {
  code(variant,'商品');
  const { title } = variantOf(data,variant);
  const current = shelfOf(data,variant,now);
  const rows = [];
  for (const move of data.counts.filter(item=>item.variant===variant)) {
    rows.push({ type:'count', at:move.at, serial:move.serial, label:move.note,
      before:move.before, after:move.after, change:move.after-move.before });
  }
  for (const payment of checkoutLines(data).filter(item=>item.replacement===variant)) {
    rows.push({ type:'issue', at:payment.at, serial:payment.serial, label:payment.reference,
      claim:payment.claim, change:-1 });
  }
  rows.sort((a,b)=>b.serial-a.serial);
  let count = current.stock;
  for (const row of rows) {
    if (row.type === 'count') {
      requireFact(row.after===count,'journal-mismatch','盘点与后续换货出库无法对账',500);
    } else {
      row.after = count;
      row.before = count-row.change;
    }
    count = row.before;
  }
  return { variant,title,current,rows,opening:count,net:current.stock-count };
}

function escaped(value) {
  const text = String(value ?? '').replace(/[\r\n\t]/g,' ');
  return /^[=+@-]/.test(text) ? "'" + text : text;
}

export function exportCloseout(bundle) {
  const rows = [['结算日','原门店','结算号','售后','小票','件位','方式','款项（分）','换出规格']];
  for (const row of bundle.payments) {
    rows.push([row.day,row.store,row.reference,row.claim,row.sale,row.unit,
      row.kind==='refund'?'退款':'换货',row.value,row.replacement]);
  }
  return rows.map(row=>row.map(escaped).join('\t')).join('\n')+'\n';
}
