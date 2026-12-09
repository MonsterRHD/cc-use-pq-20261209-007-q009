export class CounterError extends Error {
  constructor(code, message, status = 422, detail) {
    super(message);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

export function requireFact(rule, code, message, status, detail) {
  if (!rule) throw new CounterError(code, message, status, detail);
}

export function code(value, label) {
  requireFact(typeof value === 'string' && /^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(value),
    'invalid-code', label + '编号不合法');
  return value;
}

export function words(value, label, max = 180) {
  requireFact(typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max,
    'invalid-text', label + '须填写，限 ' + max + ' 字');
  return value.trim();
}

export function integer(value, label, lo = 0, hi = 1_000_000) {
  requireFact(Number.isSafeInteger(value) && value >= lo && value <= hi,
    'invalid-number', label + '超出范围');
  return value;
}

export function choice(value, allowed, label) {
  requireFact(allowed.includes(value), 'invalid-choice', '请选择' + label);
  return value;
}

export function markedDate(value) {
  requireFact(typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value),
    'invalid-date', '日期须按 YYYY-MM-DD 输入');
  const stamp = new Date(value + 'T00:00:00Z');
  requireFact(!Number.isNaN(+stamp) && stamp.toISOString().slice(0, 10) === value,
    'invalid-date', '日期不存在');
  return value;
}

export const staff = { MEI: 'counter', QIN: 'cashier', XI: 'stock' };

export function authorize(actor, duty) {
  requireFact(Object.hasOwn(staff, actor) && staff[actor] === duty,
    'wrong-desk', '该岗位不能完成此操作', 403);
}

export const reasons = Object.freeze({
  attachment: '附件问题',
  wash: '洗后问题',
  fit: '尺码不合',
});
