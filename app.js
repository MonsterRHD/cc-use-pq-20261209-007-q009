import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { Ledger } from './ledger/register.js';
import { sample } from './service/sample.js';
import { Counter } from './service/counter.js';
import { createCounterServer } from './service/http.js';
import { compile } from './delivery/compile.js';

export async function start({ port = 4173, database = 'var/counter.json', assets = 'dist', clock = () => new Date() } = {}) {
  const location = resolve(assets);
  let manifest;
  try { manifest = JSON.parse(await readFile(resolve(location, 'manifest.json'), 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    manifest = await compile(location);
  }
  const clerk = new Counter(new Ledger(resolve(database), { clock, seed: () => sample(clock()) }));
  const server = createCounterServer(clerk, location, manifest);
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', done);
  });
  return { server, clerk, origin: 'http://127.0.0.1:' + server.address().port };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await start({ port: Number(process.env.PORT ?? 4173),
    database: process.env.COUNTER_FILE || 'var/counter.json' });
  console.log('童装换退服务台 ' + result.origin);
}
