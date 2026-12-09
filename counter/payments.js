import { n, get, panel, table, state, money, pairs, input, field } from './dom.js';
import { open } from './gateway.js';

export async function render(context) {
  const specific = context.id ? '/'+encodeURIComponent(context.id) : '';
  const payment = await get('/api/payments'+specific);
  if (!context.live()) return;
  const content = context.id ? panel('正式结算记录',pairs([
    ['结算号',payment.reference],['类型',state(payment.kind)],['款项',money(payment.value)],
    ['该件实付',money(payment.paid)],['原件',payment.original],['换出规格',payment.replacement ?? '—'],
    ['小票',open(context,'sale',payment.sale,payment.sale)],['单件位',payment.unit],['保管签',payment.tag],
    ['售后',open(context,'case',payment.claim,payment.claim)],['结算时间',payment.at],
  ]), n('a',{ href:'/api/payments/'+encodeURIComponent(payment.reference),download:payment.reference+'.json' },'下载 JSON')) :
    panel('柜台已办结算',table(['结算号','售后单','方式','退款','时间'],payment.map(row=>[
      open(context,'payments',row.reference,row.reference),open(context,'case',row.claim,row.claim),
      state(row.kind),money(row.value),row.at,
    ])));
  const reference = input('凭证号',{ maxlength:40 });
  const lookup = n('form',{ onsubmit:event => {
    event.preventDefault();
    if(reference.value.trim()) context.show('payments',reference.value.trim().toUpperCase());
  } },field('凭证号',reference),n('button',{type:'submit'},'查询凭证'));
  context.root.replaceChildren(n('div',{class:'heading'},n('h2',{},'结算凭证'),open(context,'payments','','全部凭证')),
    lookup,content);
}
