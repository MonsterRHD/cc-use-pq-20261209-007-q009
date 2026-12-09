import { n, get, panel, table, state, pairs } from './dom.js';
import { open } from './gateway.js';

export async function render(context) {
  const entry = await get('/api/journal/' + encodeURIComponent(context.id));
  if (!context.live()) return;
  const rows = entry.rows.map(row=>[
    row.at,row.type==='count'?'盘点':'换出',
    row.type==='count'?row.label:open(context,'payments',row.label,row.label),
    row.claim?open(context,'case',row.claim,row.claim):'—',
    row.before,row.change,row.after,
  ]);
  context.root.replaceChildren(n('div',{ class:'heading' },n('h2',{},'库存流水'),open(context,'stock','','返回库存')),
    panel(entry.title,pairs([
      ['起始库存',entry.opening],['净变化',entry.net],['账面库存',entry.current.stock],
      ['正在预留',entry.current.held],['当前可用',entry.current.available],
    ])),
    panel('正式库存变化',table(['时间','类型','依据','关联售后','原值','增减','结果'],rows)));
}
