import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rollup } from 'rollup';

const root = fileURLToPath(new URL('..',import.meta.url));

// 390px 冷启动路径有累计脚本 13 KiB 预算；压缩只去除空白与局部改名，
// 跨分包的导出别名和字符串文案保持不变。缺少 terser 时回退为 Rollup 产物。
let terserMinify = null;
try {
  ({ minify: terserMinify } = await import('terser'));
} catch { terserMinify = null; }

async function minifyChunk(code) {
  if (!terserMinify) return code;
  const result = await terserMinify(code, {
    module: true,
    ecma: 2022,
    compress: { passes: 2 },
    mangle: { toplevel: false },
    format: { comments: false },
  });
  if (!result?.code) throw new Error('脚本压缩失败');
  return result.code;
}

export async function compile(path = resolve('dist')) {
  await mkdir(path,{ recursive:true });
  const bundle = await rollup({ input:join(root,'counter/entry.js') });
  const chunks = [];
  const entries = {};
  try {
    for (const [mode, options] of Object.entries({
      default:{ entryFileNames:'start-[hash].js', chunkFileNames:'[name]-[hash].js' },
      single:{ entryFileNames:'single-[hash].js', inlineDynamicImports:true },
    })) {
      const generated = await bundle.generate({ format:'es', ...options });
      for (const item of generated.output) {
        if (item.type !== 'chunk') throw new TypeError('柜台构建必须生成脚本');
        if (item.isEntry) entries[mode] = item.fileName;
        const code = await minifyChunk(item.code);
        await writeFile(join(path,item.fileName),code);
        chunks.push({ name:item.fileName, size:Buffer.byteLength(code), mode,
          imports:item.imports,dynamic:item.dynamicImports,
          sources:Object.keys(item.modules).map(file=>relative(root,file)),
        });
      }
    }
  } finally { await bundle.close(); }
  const styles = await readFile(join(root,'counter/skin.css'));
  const css = 'theme-' + createHash('sha256').update(styles).digest('hex').slice(0,10) + '.css';
  await writeFile(join(path,css),styles);
  const manifest = { entries, css, chunks, assets:[...chunks.map(chunk=>chunk.name),css] };
  const allowed = new Set(manifest.assets);
  for (const item of chunks) {
    const bytes = await readFile(join(path,item.name));
    if (bytes.length !== item.size || [...item.imports,...item.dynamic].some(name=>!allowed.has(name))) {
      throw new Error('生成脚本或引用不完整');
    }
  }
  await writeFile(join(path,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await compile(),null,2));
}
