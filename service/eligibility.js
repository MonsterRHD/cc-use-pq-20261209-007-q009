import { reasons } from '../ledger/input.js';

const daysAllowed = { attachment:30, wash:30, fit:7 };

export function deadlines(receipt, now) {
  const start = receipt.sold + 'T00:00:00.000Z';
  const checks = {};
  for (const [reason, days] of Object.entries(daysAllowed)) {
    const deadline = new Date(start);
    deadline.setUTCDate(deadline.getUTCDate()+days);
    const end = deadline.toISOString();
    const phase = now < start ? 'before-sale' : now >= end ? 'closed' : 'open';
    checks[reason] = { reason, title:reasons[reason], days, start, end, phase };
  }
  return checks;
}

export function explainEligibility(receipt, units, at) {
  const cutoffs = deadlines(receipt,at);
  const reasons = Object.values(cutoffs);
  const unclaimed = units.filter(unit=>unit.eligible);
  const reasonsOpen = reasons.filter(reason=>reason.phase==='open');
  return {
    at,
    canApply:unclaimed.length>0 && reasonsOpen.length>0,
    unclaimed:unclaimed.length,
    inUse:units.length-unclaimed.length,
    reasons,
  };
}
