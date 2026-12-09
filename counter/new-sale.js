import { n, get, panel, input, field, select, box, commit } from './dom.js';
import { open } from './gateway.js';

export async function render(context) {
  const catalog = await get('/api/catalog');
  if (!context.live()) return;
  const id = input('小票号',{ maxlength:40 });
  const sold = input('购买日期',{ type:'date' });
  const store = input('购买门店',{ maxlength:48 });
  const list = n('div',{class:'sales-lines'});
  const lines = [];
  function addLine() {
    if (lines.length >= 20) return;
    const model = select('规格',catalog.map(row => [row.id,row.title]));
    const quantity = input('件数',{ type:'number',min:1,max:30,value:1 });
    const paid = input('该行实付分',{ type:'number',min:1,max:3000000 });
    const row = { model, quantity, paid };
    const view = n('fieldset',{},n('legend',{},'商品行'),field('规格',model),
      field('件数',quantity),field('实付分',paid),n('button',{type:'button',onclick:() => {
        if (lines.length > 1) { lines.splice(lines.indexOf(row),1);view.remove(); }
      }},'移除此行'));
    lines.push(row);
    list.append(view);
  }
  addLine();
  const output = box();
  context.root.replaceChildren(n('div',{class:'heading'},n('h2',{},'补录购买小票'),open(context,'queue','','返回柜台')),
    panel('购买记录',field('小票号',id),field('日期',sold),field('门店',store),list,
      n('button',{type:'button',onclick:addLine},'增加商品行'),
      commit('登记小票',output,() => ['/api/sale',{
        actor:'QIN',id:id.value.trim().toUpperCase(),sold:sold.value,store:store.value,
        lines:lines.map(({ model,quantity,paid },index) => ({
          id:'L'+(index+1),variant:model.value,quantity:Number(quantity.value),paid:Number(paid.value),
        })),
      }],data => context.live() && context.show('sale',data.receipt.id)),output));
}
