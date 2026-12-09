import { n, get, panel, pairs, state, table, select, input, field, textarea, box, commit } from './dom.js';
import { open } from './gateway.js';

function countForm(context, shelves) {
  const product = select('盘点商品',shelves.map(row => [row.id,row.title]));
  const counted = input('实有库存',{ type:'number',min:0,max:10000 });
  const note = textarea('盘点依据');
  const output = box();
  const active = () => shelves.find(row => row.id === product.value);
  const reference = n('p',{});
  const show = () => {
    counted.value = active().stock;
    reference.textContent = '当前账面 ' + active().stock + ' 件 · 已预留 ' + active().held + ' 件';
  };
  product.addEventListener('change',show);
  show();
  return panel('盘点登记',field('商品',product),reference,field('实有',counted),field('依据',note),
    commit('确认盘点',output,() => ['/api/stock',{
      actor:'XI',variant:product.value,expected:active().stock,
      counted:counted.value ? Number(counted.value) : null,note:note.value,
    }], () => context.live() && context.refresh()),output);
}

function movement(context, item) {
  const mode = select('实物交接',[['quarantined','隔离保管'],['returned','归还原物']]);
  if (item.result === 'mismatch') mode.value = 'returned';
  const note = textarea('实物交接说明');
  const output = box();
  const section = n('details',{},n('summary',{},'办理交接'),
    field('去向',mode),field('交接说明',note),
    commit('确认交接',output,() => ['/api/custody/' + item.tag,{
      actor:'XI',state:mode.value,note:note.value,
    }], () => context.live() && context.refresh()),output);
  return section;
}

export async function render(context) {
  const query = context.id ? '?state=' + encodeURIComponent(context.id) : '';
  const stock = await get('/api/stock'+query);
  if (!context.live()) return;
  const filter = select('保管状态',[['','全部'],['at-counter','柜台保管'],['quarantined','已隔离'],['returned','已返还']]);
  filter.value = context.id;
  filter.addEventListener('change', () => context.show('stock',filter.value));
  context.root.replaceChildren(n('div',{ class:'heading' },n('h2',{},'库存与保管'),
    n('span',{ class:'heading-actions' },
      open(context,'handover','','办理跨班交接'),
      open(context,'queue','','返回柜台'))),
    panel('可售库存',table(['规格','账面','已预留','可用'],stock.shelves.map(row => [open(context,'journal',row.id,row.title),row.stock,row.held,row.available]))),
    countForm(context,stock.shelves),
    panel('已收实物与暂存柜',field('筛选',filter),table(['保管签','售后单','状态','保管人','说明','交接'],stock.items.map(item => [
      item.tag,open(context,'case',item.claim,item.claim),state(item.state),item.keeper ?? '柜台',
      item.note,
      item.state === 'at-counter' ? movement(context,item) : item.changes.at(-1)?.note ?? '—',
    ]))),
    panel('盘点记录',table(['规格','盘点前','实有','依据','时间'],stock.counts.map(row => [
      row.variant,row.before,row.after,row.note,row.at,
    ]))),
  );
}
