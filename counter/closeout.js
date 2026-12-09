import { n, get, panel, table, field, input, money, pairs, state } from './dom.js';
import { open } from './gateway.js';

export async function render(context) {
  const [start='',end=''] = context.id.split(':');
  const search = new URLSearchParams();
  if (start) search.set('start',start);
  if (end) search.set('end',end);
  const record = await get('/api/closeout?' + search);
  if (!context.live()) return;
  const from = input('结算起始日',{ type:'date',value:start });
  const to = input('结算结束日',{ type:'date',value:end });
  const filter = n('form',{ onsubmit:event=>{
    event.preventDefault();
    context.show('closeout',from.value+':'+to.value);
  } },field('起始日',from),field('结束日',to),n('button',{type:'submit'},'筛选结算日'));
  const days = record.days.flatMap(({ day,stores })=>stores.map(store=>[
    day,store.store,store.cases,store.exchanges,store.refunds,money(store.refunded),
  ]));
  const payments = record.payments.map(receipt=>[
    receipt.day,receipt.store,open(context,'payments',receipt.reference,receipt.reference),
    open(context,'case',receipt.claim,receipt.claim),state(receipt.kind),money(receipt.value),
  ]);
  const download = new URLSearchParams(search);
  download.set('download','1');
  context.root.replaceChildren(n('div',{ class:'heading' },n('h2',{},'结算对账'),open(context,'queue','','返回柜台')),
    panel('范围与合计',filter,pairs([['正式结算',record.totals.cases],['换出件数',record.totals.exchanges],
      ['退款笔数',record.totals.refunds],['退款金额',money(record.totals.refunded)]]),
      n('a',{ href:'/api/closeout?'+download },'下载对账清单')),
    panel('按结算日与原门店',table(['结算日','购买门店','结算','换货','退款','款项'],days)),
    panel('逐笔凭证',table(['结算日','购买门店','凭证','售后单','方式','款项'],payments)));
}
