import { chromium } from 'playwright-core';

export const viewport = { width:390,height:820 };
export const network = { latency:75,downloadThroughput:78*1024,uploadThroughput:35*1024 };

export function startBrowser() {
  const executablePath = process.env.CHROMIUM_EXECUTABLE || '/ms-playwright/chromium-1194/chrome-linux/chrome';
  return chromium.launch({ executablePath,headless:true,args:['--no-sandbox'] });
}

export async function monitor(browser) {
  const context = await browser.newContext({ viewport,isMobile:true,hasTouch:true,deviceScaleFactor:1 });
  const page = await context.newPage();
  const client = await context.newCDPSession(page);
  await client.send('Network.enable');
  await client.send('Network.setCacheDisabled',{ cacheDisabled:true });
  await client.send('Network.emulateNetworkConditions',{ offline:false,...network,connectionType:'cellular3g' });
  await page.addInitScript(() => {
    window.deskStats = { shifts:[],longTasks:[] };
    for (const [type, observe] of [
      ['layout-shift',entry=>{ if(!entry.hadRecentInput) window.deskStats.shifts.push(entry.value); }],
      ['longtask',entry=>window.deskStats.longTasks.push(entry.duration)],
    ]) {
      if (PerformanceObserver.supportedEntryTypes.includes(type)) {
        new PerformanceObserver(records=>records.getEntries().forEach(observe)).observe({ type,buffered:true });
      }
    }
  });
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  async function ready(view) {
    await page.waitForFunction(name => {
      const node = document.getElementById('counter');
      return node && !node.hasAttribute('aria-busy') && [name,'error'].includes(node.dataset.ready);
    },view);
    if (await page.locator('#counter[data-ready="error"]').count()) throw new Error(await page.locator('[role=alert]').innerText());
    if (errors.length) throw new Error(errors.join(' / '));
    await page.evaluate(() => new Promise(requestAnimationFrame));
  }
  async function stats() {
    return page.evaluate(() => {
      const resources = performance.getEntriesByType('resource').filter(item=>
        new URL(item.name).pathname.startsWith('/static/') && new URL(item.name).pathname.endsWith('.js'))
        .map(item=>({ name:new URL(item.name).pathname, bytes:item.transferSize,
          body:item.encodedBodySize, start:Math.round(item.startTime), duration:Math.round(item.duration) }));
      return { bytes:resources.reduce((sum,item)=>sum+item.bytes,0),resources,
        layout:window.deskStats.shifts.reduce((sum,value)=>sum+value,0),
        longTask:Math.max(0,...window.deskStats.longTasks),
        overflow:document.documentElement.scrollWidth>innerWidth,
        milestones:performance.getEntriesByType('mark').filter(item=>item.name.startsWith('counter:'))
          .map(item=>[item.name,Math.round(item.startTime)]) };
    });
  }
  return { page,context,ready,stats,errors };
}
