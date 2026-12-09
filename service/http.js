import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CounterError, requireFact } from '../ledger/input.js';
import { exportCloseout } from './reconciliation.js';

function send(res, status, value, content = 'application/json; charset=utf-8', headers = {}) {
  res.writeHead(status, { 'content-type': content, 'cache-control': 'no-store', ...headers });
  res.end(content.startsWith('application/json') ? JSON.stringify(value) : value);
}

async function fields(req) {
  requireFact(req.headers['content-type']?.split(';')[0] === 'application/json',
    'unsupported-media', '办理请求须为 JSON', 415);
  const bins = [];
  let bytes = 0;
  for await (const bin of req) {
    bytes += bin.length;
    requireFact(bytes <= 32768, 'request-limit', '请求数据过大', 413);
    bins.push(bin);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(bins)); }
  catch { throw new CounterError('invalid-json', '不能读取提交内容', 400); }
  requireFact(body && typeof body === 'object' && !Array.isArray(body),
    'invalid-body', '提交须为业务对象', 400);
  return body;
}

async function business(req, url, clerk, res) {
  const path = url.pathname.slice(5).split('/').map(decodeURIComponent);
  const [area, id, action] = path;
  if (req.method === 'GET') {
    if (path.length === 1) {
      if (area === 'queue') return clerk.receipts(url.searchParams.get('state'));
      if (area === 'stock') return clerk.stock(url.searchParams.get('state'));
      if (area === 'catalog') return clerk.catalog();
      if (area === 'payments') return clerk.payments(url.searchParams.get('sale'));
      if (area === 'handovers' || area === 'handover') return clerk.handovers();
      if (area === 'closeout') {
        const bundle=clerk.closeout(url.searchParams.get('start'),url.searchParams.get('end'));
        if (url.searchParams.get('download') === '1') {
          send(res,200,exportCloseout(bundle),'text/tab-separated-values; charset=utf-8',
            { 'content-disposition':'attachment; filename="closeout.tsv"' });
          return;
        }
        return bundle;
      }
    }
    if (path.length === 2) {
      if (area === 'sale') return clerk.sale(id);
      if (area === 'case') return clerk.case(id);
      if (area === 'stock') return clerk.shelf(id);
      if (area === 'journal') return clerk.journal(id);
      if (area === 'payments') return clerk.lookupPayment(id);
      if (area === 'handovers') return clerk.handover(id);
    }
  } else if (req.method === 'POST') {
    const body = await fields(req);
    if (path.length === 1) {
      if (area === 'sale') return clerk.saleEntry(body);
      if (area === 'case') return clerk.claimEntry(body);
      if (area === 'stock') return clerk.count(body);
      if (area === 'handovers' || area === 'handover') return clerk.handoverEntry(body);
    }
    if (path.length === 2 && area === 'custody') return clerk.custody(id, body);
    if (path.length === 3 && area === 'case') {
      if (action === 'receive') return clerk.receive(id, body);
      if (action === 'settle') return clerk.complete(id, body);
      if (action === 'cancel') return clerk.cancel(id, body);
      if (action === 'return') return clerk.returnCase(id, body);
    }
  }
  throw new CounterError('missing-route', '没有该业务入口', 404);
}

function shellNav() {
  return '<header><aside>零售售后</aside><h1>童装换退服务台</h1><nav>' +
    '<a href="/" data-open="queue">柜台</a><a href="/?view=stock" data-open="stock">库存与保管</a>' +
    '<a href="/?view=handover" data-open="handover">跨班交接</a>' +
    '<a href="/?view=payments" data-open="payments">结算凭证</a><a href="/?view=closeout" data-open="closeout">对账</a></nav></header>';
}

function shell(manifest, single) {
  const entry = single ? manifest.entries.single : manifest.entries.default;
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>童装换退服务台</title><link rel="stylesheet" href="/static/' + manifest.css + '"></head>' +
    '<body>' + shellNav() +
    '<main id="counter" aria-busy="true"><p>正在打开柜台</p></main>' +
    '<footer>演示小票、价格及售后规则</footer><script type="module" src="/static/' +
    entry + '"></script></body></html>';
}

export function createCounterServer(clerk, directory, manifest) {
  const assets = new Set(manifest.assets);
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname.startsWith('/api/')) {
        const outcome = await business(req, url, clerk, res);
        if (!res.writableEnded) send(res, 200, outcome);
      } else if (req.method === 'GET' && url.pathname === '/') {
        send(res, 200, shell(manifest, url.searchParams.get('mode') === 'single'),
          'text/html; charset=utf-8');
      } else if (req.method === 'GET' && url.pathname.startsWith('/static/')) {
        const name = url.pathname.slice(8);
        requireFact(assets.has(name), 'missing-static', '未找到构建资源', 404);
        const value = await readFile(join(directory, name));
        send(res, 200, value, name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8',
          { 'cache-control': 'public,max-age=31536000,immutable' });
      } else throw new CounterError('missing-route', '没有该页面', 404);
    } catch (error) {
      if (res.writableEnded) return;
      const businessError = error instanceof CounterError;
      if (!businessError && !(error instanceof URIError)) console.error(error);
      send(res, businessError ? error.status : error instanceof URIError ? 400 : 500,
        { code: businessError ? error.code : 'failed',
          message: businessError ? error.message : '柜台未能完成此次操作', detail: error.detail });
    }
  });
}
