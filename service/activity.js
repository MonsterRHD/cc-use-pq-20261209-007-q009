import { choice } from '../ledger/input.js';
import { variantOf, purchaseOf, eligibleUnits, saleTotal } from '../ledger/sales.js';
import { activeHold, alternatives, shelfOf } from '../ledger/shelf.js';
import { claimView, statuses } from './cases.js';
import { custodyReport } from './custody.js';
import { explainEligibility } from './eligibility.js';

export function saleView(data, id, now) {
  const receipt = purchaseOf(data, id);
  const units = eligibleUnits(data, id);
  return { ...receipt, total: saleTotal(receipt), units, eligibility:explainEligibility(receipt,units,now),
    history: Object.values(data.claims).filter(claim => claim.sale === id)
      .map(claim => claimView(data, claim, now)),
    variants: Object.fromEntries([...new Set(units.map(row => row.variant))]
      .map(id => [id, alternatives(data, id, now)])),
  };
}

export function summary(data, now, filter = null) {
  if (filter) choice(filter, statuses, '案件状态');
  const counts = Object.fromEntries(statuses.map(status => [status, 0]));
  const rows = [];
  let waitingStock = 0;
  let refunded = 0;
  for (const claim of Object.values(data.claims)) {
    counts[claim.status]++;
    refunded += claim.settlement?.value ?? 0;
    const reserveExpired = claim.replacement && ['review','received'].includes(claim.status) && !activeHold(claim, now);
    waitingStock += Number(Boolean(reserveExpired));
    if (!filter || claim.status === filter) {
      rows.push({
        id: claim.id, sale: claim.sale, unit: claim.unit, title: variantOf(data, claim.variant).title,
        remedy: claim.remedy, status: claim.status, reserveExpired: Boolean(reserveExpired),
        opened: claim.events[0].at,
      });
    }
  }
  rows.sort((a, b) => b.opened.localeCompare(a.opened) || Number(b.id.slice(1)) - Number(a.id.slice(1)));
  return {
    visible: rows, serial: data.serial, counts, waitingStock, refunded,
    receipts: Object.values(data.sales).sort((a,b) => b.sold.localeCompare(a.sold) || a.id.localeCompare(b.id))
      .map(sale => ({ id: sale.id, store: sale.store, sold: sale.sold, total: saleTotal(sale) })),
  };
}

export function warehouse(data, now, filter = null) {
  const allowed = ['at-counter','quarantined','returned'];
  if (filter) choice(filter, allowed, '保管状态');
  const items = custodyReport(data, filter);
  const shelves = Object.keys(data.variants).map(id => shelfOf(data, id, now));
  return { shelves, items, counts: data.counts.slice().reverse(), serial: data.serial };
}

export function checkoutLines(data, filter = null) {
  return Object.values(data.claims).filter(claim => claim.settlement && (!filter || filter === claim.sale))
    .map(claim => ({ claim: claim.id, ...claim.settlement }))
    .sort((a, b) => b.at.localeCompare(a.at) || a.reference.localeCompare(b.reference));
}
