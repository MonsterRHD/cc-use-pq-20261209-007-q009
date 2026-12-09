import { empty } from '../ledger/register.js';
import { addSale } from '../ledger/sales.js';

function earlier(date, days) {
  const stamp = new Date(date);
  stamp.setUTCDate(stamp.getUTCDate() - days);
  return stamp.toISOString().slice(0, 10);
}

export function sample(today = new Date()) {
  const state = empty();
  const variants = [
    ['YS-73','云杉连身衣 · 米白 73','YS','73','米白',4],
    ['YS-80','云杉连身衣 · 米白 80','YS','80','米白',1],
    ['YS-B80','云杉连身衣 · 深蓝 80','YS','80','深蓝',2],
    ['QQ-80','秋雀外搭 · 灰绿 80','QQ','80','灰绿',2],
    ['QQ-90','秋雀外搭 · 灰绿 90','QQ','90','灰绿',0],
  ];
  for (const [id,title,family,size,color,stock] of variants) {
    state.variants[id] = { id, title, family, size, color, stock };
  }
  addSale(state, { id:'T-210', store:'梧桐路店', sold:earlier(today, 1), lines:[
    { id:'L1', variant:'YS-73', quantity:3, paid:18001 },
    { id:'L2', variant:'QQ-80', quantity:1, paid:12900 },
  ] });
  addSale(state, { id:'T-211', store:'梧桐路店', sold:earlier(today, 2), lines:[
    { id:'L1', variant:'YS-73', quantity:2, paid:14000 },
  ] });
  addSale(state, { id:'T-198', store:'南河街店', sold:earlier(today, 8), lines:[
    { id:'L1', variant:'QQ-80', quantity:1, paid:9900 },
  ] });
  return state;
}
