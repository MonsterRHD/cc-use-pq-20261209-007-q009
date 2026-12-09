import { n, get, money, state, table, select, field, panel, input } from './dom.js';

function address(view, id = '') {
  const search = new URLSearchParams(location.search);
  search.delete('view');
  search.delete('id');
  if (view !== 'queue') search.set('view', view);
  if (id) search.set('id', id);
  return '/?' + search.toString();
}

export function open(context, view, id, title) {
  return n('a', { href:address(view, id), onclick:event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    context.show(view, id);
  } }, title);
}

async function queue(context) {
  const query = context.id ? '?state=' + encodeURIComponent(context.id) : '';
  const data = await get('/api/queue' + query);
  if (!context.live()) return;
  const states = [['','全部'],['review','待验收'],['received','已验待结'],['completed','已结算'],
    ['rejected','实物不符'],['cancelled','已取消']];
  const filter = select('案件状态', states);
  filter.value = context.id;
  filter.addEventListener('change', () => context.show('queue', filter.value));
  const recent = data.receipts.map(row => [
    open(context,'sale',row.id,row.id), row.store, row.sold, money(row.total),
  ]);
  const rows = data.visible.map(row => [
    open(context,'case',row.id,row.id), row.sale, row.title, state(row.remedy),
    state(row.status), row.reserveExpired ? '预留已过期' : '—',
  ]);
  const receipt = input('小票号', { placeholder:'例如 T-210', maxlength:40 });
  const lookup = n('form', { onsubmit:event => {
    event.preventDefault();
    const chosen = receipt.value.trim().toUpperCase();
    if (chosen) context.show('sale',chosen);
  } }, field('按小票办理', receipt), n('button',{ type:'submit' },'查询小票'));
  context.root.replaceChildren(n('div',{ class:'heading' },n('h2',{},'柜台总览'),
    open(context,'new-sale','','补录小票')),
    n('div',{ class:'stats' },[
      ['待验收',data.counts.review],['已收待结',data.counts.received],
      ['预留过期',data.waitingStock],['累计退款',money(data.refunded)],
    ].map(([title,number]) => n('article',{},n('span',{},title),n('strong',{},number)))),
    panel('最近小票',lookup,table(['小票','门店','购买日','实付'],recent)),
    panel('售后单',field('状态筛选',filter),table(['单号','小票','商品','方式','状态','预留'],rows)),
  );
}

export function mount(loaders) {
  const root = document.querySelector('#counter');
  let generation = 0;
  async function show(raw, id = '', historyMode = true) {
    const view = Object.hasOwn(loaders, raw) ? raw : 'queue';
    if (historyMode) history.pushState(null,'',address(view,id));
    const stamp = ++generation;
    const live = () => stamp === generation;
    root.dataset.ready = '';
    root.setAttribute('aria-busy','true');
    root.replaceChildren(n('p',{},'正在读取办理资料'));
    const context = { root, view, id, live, show, refresh:() => show(view,id,false) };
    try {
      const render = view === 'queue' ? queue : (await loaders[view]()).render;
      if (!live()) return;
      await render(context);
      if (live()) {
        root.dataset.ready = view;
        performance.mark('counter:' + view + ':ready');
      }
    } catch (error) {
      if (live()) {
        root.dataset.ready = 'error';
        root.replaceChildren(n('p',{ role:'alert' },error.message),open(context,'queue','','返回柜台'));
      }
    } finally {
      if (live()) root.removeAttribute('aria-busy');
    }
  }
  const read = () => {
    const query = new URLSearchParams(location.search);
    show(query.get('view') || 'queue',query.get('id') || '',false);
  };
  window.addEventListener('popstate',read);
  document.querySelectorAll('[data-open]').forEach(anchor => anchor.addEventListener('click',event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    show(anchor.dataset.open);
  }));
  read();
}
