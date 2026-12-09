import { mount } from './gateway.js';
mount({
  sale: () => import('./sale.js'),
  'new-sale': () => import('./new-sale.js'),
  case: () => import('./case.js'),
  stock: () => import('./stock.js'),
  handover: () => import('./handover.js'),
  payments: () => import('./payments.js'),
  closeout: () => import('./closeout.js'),
  journal: () => import('./journal.js'),
});
