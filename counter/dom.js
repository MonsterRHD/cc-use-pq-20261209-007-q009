export const names = {
  review:'待验收', received:'已验待结', completed:'已结算', rejected:'实物不符', cancelled:'已取消',
  exchange:'换货', refund:'退款', verified:'实物一致', mismatch:'实物不符',
  'at-counter':'柜台保管', quarantined:'已隔离', returned:'已返还',
  opened:'申请成立', settled:'完成结算', 'terminated-return':'终止并归还',
};

export function n(tag, attributes = {}, ...children) {
  const elm = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) elm.addEventListener(key.slice(2), value);
    else elm.setAttribute(key, value === true ? '' : String(value));
  }
  for (const item of children.flat(Infinity)) {
    if (item !== null && item !== undefined && item !== false) elm.append(item);
  }
  return elm;
}

export const money = cents => '¥' + (cents / 100).toFixed(2);
export const state = value => n('span', { class:'tag ' + value }, names[value] ?? value);
export const panel = (title, ...contents) => n('section', { class:'panel' }, n('h3', {}, title), contents);
export const input = (label, attrs = {}) => n('input', { 'aria-label':label, ...attrs });
export const textarea = label => n('textarea', { 'aria-label':label, maxlength:180, rows:2 });
export const field = (label, control) => n('label', {}, n('span', {}, label), control);
export const box = () => n('p', { role:'status', class:'feedback' });

export function table(headers, rows, empty = '暂无记录') {
  return rows.length ? n('div', { class:'table' }, n('table', {},
    n('thead', {}, n('tr', {}, headers.map(text => n('th', { scope:'col' }, text)))),
    n('tbody', {}, rows.map(row => n('tr', {}, row.map(cell => n('td', {}, cell))))))) : n('p', {}, empty);
}

export function pairs(items) {
  return n('dl', { class:'pairs' }, items.map(([key, value]) => [
    n('dt', {}, key), n('dd', {}, value),
  ]));
}

export function select(label, choices) {
  return n('select', { 'aria-label':label }, choices.map(([value,title,disabled]) =>
    n('option', { value, disabled }, title)));
}

async function json(response) {
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.message);
    error.code = result.code;
    throw error;
  }
  return result;
}

export async function get(url) {
  return json(await fetch(url));
}

function newRequest() {
  return crypto.randomUUID().toUpperCase();
}

export function commit(label, output, build, after) {
  let key;
  let sent;
  const button = n('button', { class:'primary', type:'button', onclick:async () => {
    button.disabled = true;
    try {
      const [url, draft] = build();
      const signature = JSON.stringify([url, draft]);
      if (signature !== sent) { sent = signature; key = newRequest(); }
      const data = await json(await fetch(url, {
        method:'POST', headers:{ 'content-type':'application/json' }, body:JSON.stringify({ ...draft, request:key }),
      }));
      output.textContent = data.replay ? '已取回原回执' : '已办理';
      output.classList.remove('error');
      await after(data);
    } catch (error) {
      output.textContent = error.message;
      output.classList.add('error');
    } finally {
      button.disabled = false;
    }
  } }, label);
  return button;
}
