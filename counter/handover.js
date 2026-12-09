import { n, get, panel, table, pairs, money, field, input, select, box, commit } from './dom.js';
import { open } from './gateway.js';

const OUTCOMES = [['received', '接班人实际收到'], ['not-handed', '实物尚未交到接班人']];

function outTag(outcome) {
  return n('span', { class: 'ho ' + outcome },
    outcome === 'received' ? '实际收到' : '尚未交到');
}

function recordTable(context, records) {
  return table(['交接单', '交班人 → 接班人', '完成时间', '件数', '实际收到', '尚未交到', '明细'],
    records.map(r => [
      open(context, 'handover', r.id, r.id),
      r.fromClerk + ' → ' + r.toClerk,
      r.at.replace('T', ' ').slice(0, 16),
      r.total, r.received, r.notHanded,
      open(context, 'handover', r.id, '查看记录'),
    ]), '还没有已完成的交接记录');
}

function checkPanel(context, board) {
  const from = input('交班人', { placeholder: '例如 白班 · 周敏', maxlength: 40, autocomplete: 'off' });
  const to = input('接班人', { placeholder: '例如 晚班 · 小夏', maxlength: 40, autocomplete: 'off' });
  const note = input('交接说明', { placeholder: '跨班实物交接总说明', maxlength: 180 });
  const rows = board.cabinet.map(item => {
    const outcome = select('核对结果 · ' + item.tag, OUTCOMES);
    const keeper = input('保管人 · ' + item.tag,
      { placeholder: '未交到接班人时，填写当前保管人', maxlength: 40, autocomplete: 'off' });
    const lineNote = input('逐件说明 · ' + item.tag, { placeholder: '核对备注（可留空）', maxlength: 180 });
    const keeperWrap = field('争议衣物保管人 · ' + item.tag, keeper);
    const sync = () => { keeperWrap.hidden = outcome.value !== 'not-handed'; };
    outcome.addEventListener('change', sync);
    sync();
    const head = n('p', { class: 'ho-head' },
      n('strong', {}, item.tag), n('span', {}, ' ' + item.title),
      n('span', { class: 'cat ' + item.category }, item.categoryText),
      n('span', { class: 'tag ' + item.state }, item.state === 'at-counter' ? '柜台保管' : '已隔离'),
      item.reference ? n('span', { class: 'ho-money' }, '资金 ' + money(item.refund) + ' · ' + item.reference) : null);
    return { item, outcome, keeper, lineNote, node: n('div', { class: 'ho-row' }, head,
      field('逐件核对结果 · ' + item.tag, outcome), keeperWrap,
      field('逐件说明 · ' + item.tag, lineNote)) };
  });
  const output = box();
  const form = n('div', {},
    field('交班人（原班保管）', from), field('接班人（晚班接管）', to), field('交接说明', note),
    n('p', { class: 'hint' }, '请逐件核对柜内 ' + board.cabinet.length +
      ' 件实物：实际交到接班人手上的记“实际收到”；未交到或有争议的记“尚未交到”，并写明由谁保管。'),
    rows.map(row => row.node),
    commit('完成跨班交接', output, () => ['/api/handovers', {
      actor: 'XI', fromClerk: from.value.trim(), toClerk: to.value.trim(), note: note.value.trim(),
      lines: rows.map(row => ({
        tag: row.item.tag, outcome: row.outcome.value,
        custodian: row.keeper.value.trim(), note: row.lineNote.value.trim(),
      })),
    }], data => context.live() && context.show('handover', data.handover.id)), output);
  return panel('逐件核对与交接', form);
}

function detailPanel(context, handover) {
  const head = pairs([
    ['交接单号', handover.id],
    ['交班人（原班）', handover.fromClerk],
    ['接班人（晚班）', handover.toClerk],
    ['完成时间', handover.closedAt.replace('T', ' ').slice(0, 16)],
    ['交接总说明', handover.note],
    ['核对合计', '实际收到 ' + handover.counts.received + ' 件 · 尚未交到 ' + handover.counts['not-handed'] + ' 件'],
  ]);
  const lines = table(['保管签', '售后单', '商品', '柜内类别', '核对结果', '当前保管人', '资金/凭证', '逐件说明'],
    handover.lines.map(line => [
      line.tag,
      open(context, 'case', line.claim, line.claim),
      line.title,
      line.categoryText,
      outTag(line.outcome),
      n('strong', { class: 'keeper' }, line.custodian),
      line.reference ? open(context, 'payments', line.reference, line.reference) : '无结算',
      line.note || '—',
    ]));
  return panel('交接单 ' + handover.id + ' · 逐件结果', head, lines);
}

export async function render(context) {
  if (context.id) {
    const handover = await get('/api/handovers/' + encodeURIComponent(context.id));
    if (!context.live()) return;
    context.root.replaceChildren(
      n('div', { class: 'heading' }, n('h2', {}, '交接记录 ' + handover.id),
        open(context, 'handover', '', '返回交接记录'),
        open(context, 'stock', '', '返回库存与保管')),
      detailPanel(context, handover));
    return;
  }
  const board = await get('/api/handovers');
  if (!context.live()) return;
  context.root.replaceChildren(
    n('div', { class: 'heading' }, n('h2', {}, '跨班实物交接'),
      open(context, 'stock', '', '返回库存与保管')),
    panel('已完成的交接记录', recordTable(context, board.records)),
    board.cabinet.length ? checkPanel(context, board)
      : panel('暂存柜', n('p', {}, '柜内没有待交接实物；可在库存与保管页面查看货架与保管状态。')),
  );
}
