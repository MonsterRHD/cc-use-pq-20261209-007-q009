import { authorize, code, requireFact } from '../ledger/input.js';
import { addSale, variantOf } from '../ledger/sales.js';
import { adjustStock, shelfOf } from '../ledger/shelf.js';
import { claimOf, claimView, openClaim, checkItem, closeClaim, cancelClaim, terminateReturn } from './cases.js';
import { changeCustody } from './custody.js';
import { handoverBoard, handoverOf, handoverView, createHandover } from './handover.js';
import { saleView, summary, warehouse, checkoutLines } from './activity.js';

import { closeout, shelfJournal } from './reconciliation.js';

export class Counter {
  constructor(ledger) { this.ledger = ledger; }

  receipts(state) { return this.ledger.read((data, now) => summary(data, now, state)); }
  sale(id) { return this.ledger.read((data, now) => saleView(data, id, now)); }
  case(id) { return this.ledger.read((data, now) => claimView(data, claimOf(data, id), now)); }
  stock(filter) { return this.ledger.read((data, now) => warehouse(data, now, filter)); }
  shelf(id) { return this.ledger.read((data, now) => shelfOf(data, id, now)); }

  closeout(start, end) {
    return this.ledger.read(data => closeout(data, start, end));
  }

  journal(id) {
    return this.ledger.read((data, now) => shelfJournal(data, id, now));
  }

  lookupPayment(id) {
    code(id, '结算凭证');
    return this.ledger.read(data => {
      const row = checkoutLines(data).find(file => file.reference === id);
      requireFact(row, 'missing-settlement', '未查到结算凭证', 404);
      return row;
    });
  }

  payments(sale) {
    if (sale) code(sale, '小票');
    return this.ledger.read(data => checkoutLines(data, sale));
  }

  saleEntry(body) {
    authorize(body.actor, 'cashier');
    return this.ledger.commit('sale', body, data => ({ receipt: addSale(data, body) }));
  }

  claimEntry(body) {
    authorize(body.actor, 'counter');
    return this.ledger.commit('open', body, (data, now) => ({
      claim: claimView(data, openClaim(data, body, now), now),
    }));
  }

  receive(id, body) {
    authorize(body.actor, 'counter');
    return this.ledger.commit('receive/' + id, body, (data, now) => {
      const claim = checkItem(data, claimOf(data, id), body, now);
      return { claim: claimView(data, claim, now) };
    });
  }

  complete(id, body) {
    authorize(body.actor, 'cashier');
    return this.ledger.commit('settle/' + id, body, (data, now) => {
      const claim = closeClaim(data, claimOf(data, id), body, now);
      return { claim: claimView(data, claim, now), settlement: claim.settlement };
    });
  }

  cancel(id, body) {
    authorize(body.actor, 'counter');
    return this.ledger.commit('cancel/' + id, body, (data, now) => {
      const claim = cancelClaim(claimOf(data, id), body, now);
      return { claim: claimView(data, claim, now) };
    });
  }

  custody(tag, body) {
    authorize(body.actor, 'stock');
    return this.ledger.commit('custody/' + tag, body,
      (data, now) => ({ item: changeCustody(data, tag, body, now) }));
  }

  handovers() {
    return this.ledger.read(data => handoverBoard(data));
  }

  handover(id) {
    return this.ledger.read(data => handoverView(data, handoverOf(data, id)));
  }

  handoverEntry(body) {
    authorize(body.actor, 'stock');
    return this.ledger.commit('handover', body,
      (data, now) => ({ handover: handoverView(data, createHandover(data, body, now)) }));
  }

  returnCase(id, body) {
    authorize(body.actor, 'stock');
    return this.ledger.commit('return/' + id, body, (data, now) => {
      const claim = terminateReturn(data, claimOf(data, id), body, now);
      return { claim: claimView(data, claim, now), item: data.custody[claim.custody] };
    });
  }

  count(body) {
    authorize(body.actor, 'stock');
    return this.ledger.commit('count', body, (data, now) => ({
      move: adjustStock(data, body, now), shelf: shelfOf(data, body.variant, now),
    }));
  }

  catalog() { return this.ledger.read(data => Object.keys(data.variants).map(id => {
    const { stock, ...item } = variantOf(data, id);
    return item;
  })); }
}
