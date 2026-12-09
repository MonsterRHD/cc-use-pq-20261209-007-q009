import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ledger, persist } from '../ledger/register.js';
import { Counter } from '../service/counter.js';
import { sample } from '../service/sample.js';

export const epoch = '2026-12-09T08:00:00.000Z';
export function setup(t, write = persist) {
  const directory = mkdtempSync(join(tmpdir(),'returns-test-'));
  t.after(() => rmSync(directory,{ recursive:true,force:true }));
  const file = join(directory,'desk.json');
  let now = new Date(epoch);
  const clock = () => now;
  const ledger = new Ledger(file,{ clock,seed:() => sample(clock()),write });
  const desk = new Counter(ledger);
  return { desk, ledger, file, clock, time: stamp => { now = new Date(stamp); } };
}

export function open(desk, request, options = {}) {
  return desk.claimEntry({ actor:'MEI',request,sale:'T-210',unit:'L1:1',remedy:'refund',
    reason:'wash',note:'看实物后再结算',...options }).claim;
}

export function receive(desk, claim, tag = 'TAG-01', result = 'verified', opts = {}) {
  return desk.receive(claim.id,{ actor:'MEI',request:'R-'+tag,expected:claim.version,tag,
    result,note:'柜台验收',...opts }).claim;
}

export function settle(desk, claim, reference = 'PAY-01', opts = {}) {
  return desk.complete(claim.id,{ actor:'QIN',request:'C-'+reference,reference,
    expected:claim.version,note:'付款与实物核对',...opts });
}

export function cancel(desk, claim, request = 'CANCEL-1', opts = {}) {
  return desk.cancel(claim.id,{ actor:'MEI',request,expected:claim.version,note:'取消办理',...opts }).claim;
}
