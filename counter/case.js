import { get, n, panel, pairs, state, money, input, box, commit, field, select, textarea, table, names } from './dom.js';
import { open } from './gateway.js';

function receiptForm(context, claim, base) {
  const tag = input('保管签',{ maxlength:40 });
  const result = select('验收结论',[['verified','实物一致'],['mismatch','实物不符']]);
  const note = textarea('验收说明');
  const output = box();
  return panel('交回实物',field('保管签',tag),field('验收结论',result),field('说明',note),
    commit('登记验收',output,() => [base + '/receive',{
      actor:'MEI',tag:tag.value.trim().toUpperCase(),result:result.value,note:note.value,expected:claim.version,
    }], () => context.live() && context.refresh()),output);
}

function settleForm(context, claim, base) {
  const reference = input('结算号',{ maxlength:40 });
  const note = textarea('结算说明');
  const output = box();
  return panel('收银结算',field('结算号',reference),field('说明',note),
    commit('确认结算',output,() => [base + '/settle',{
      actor:'QIN',reference:reference.value.trim().toUpperCase(),note:note.value,expected:claim.version,
    }], () => context.live() && context.refresh()),output);
}

function cancelForm(context, claim, base) {
  const note = textarea('取消说明');
  const output = box();
  const section = n('details', { class:'panel' }, n('summary',{},'取消申请'),
    field('取消说明',note),commit('确认取消',output,() => [base + '/cancel',{
      actor:'MEI',note:note.value,expected:claim.version,
    }], () => context.live() && context.refresh()),output);
  return section;
}

function returnForm(context, claim, base) {
  const note = textarea('归还说明');
  const output = box();
  const keeper = claim.custodyItem?.keeper ?? '柜台保管';
  return panel('当前保管人终止办理并归还',
    pairs([
      ['当前保管人', keeper],
      ['保管签', claim.custodyItem?.tag ?? '—'],
      ['实物状态', state(claim.custodyItem?.state ?? 'at-counter')],
    ]),
    n('p',{ class:'hint' },'顾客来取尚未结算的原衣时，由当前保管人终止本售后并把原物归还原主。已正式退款或已结算的商品不走此路径，退款与隔离记录仍可查询。'),
    field('归还说明',note),
    commit('终止办理并归还原物',output,() => [base + '/return',{
      actor:'XI',note:note.value,expected:claim.version,
    }], () => context.live() && context.refresh()),output);
}

function currentClaim(context, claim) {
  const values = [
    ['商品',claim.title],['小票',open(context,'sale',claim.sale,claim.sale)],
    ['原件位',claim.unit],['柜台状态',state(claim.status)],['售后原因',claim.reasonText],
    ['方式',state(claim.remedy)],['单件实付',money(claim.paid)],
  ];
  if (claim.hold) values.push(['替换规格',claim.hold.shelf.title],['仓内可用',claim.hold.shelf.available],
    ['换货预留',claim.hold.active ? '已保留至 ' + claim.hold.until : '当前未保留']);
  if (claim.custodyItem) values.push(['保管签',claim.custodyItem.tag],['实物',state(claim.custodyItem.state)],
    ['当前保管人',claim.custodyItem.keeper ?? '柜台保管']);
  if (claim.settlement) values.push(['结算凭证',open(context,'payments',claim.settlement.reference,claim.settlement.reference)]);
  return panel('售后事实',pairs(values));
}

export async function render(context) {
  const base = '/api/case/' + encodeURIComponent(context.id);
  const claim = await get(base);
  if (!context.live()) return;
  const valid = ['review','received'].includes(claim.status);
  context.root.replaceChildren(...[
    n('div',{ class:'heading' },n('h2',{},'售后 ' + claim.id),open(context,'queue','','返回柜台')),
    currentClaim(context,claim),
    claim.status === 'review' ? receiptForm(context,claim,base) : null,
    claim.status === 'received' ? settleForm(context,claim,base) : null,
    claim.status === 'received' && claim.custodyItem?.state === 'at-counter'
      ? returnForm(context,claim,base) : null,
    valid ? cancelForm(context,claim,base) : null,
    panel('办理过程',table(['步骤','岗位','说明','时间'],claim.events.map(event => [
      names[event.type] ?? event.type,event.actor,event.note,event.at,
    ]))),
  ].filter(Boolean));
}
