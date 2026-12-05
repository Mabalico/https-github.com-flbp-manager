import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createServer } from 'vite';
import { auditFanta } from './test-fanta-ux-journey.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2];
assert(['prima','dopo','fanta'].includes(mode), 'Scegli prima, dopo o fanta');
const out = path.join(root, 'docs/screenshots', mode === 'fanta' ? 'fanta-ux' : 'classifiche-mobile');
await mkdir(out, {recursive:true});
const {chromium} = createRequire(import.meta.url)(process.env.FLBP_PLAYWRIGHT_MODULE || 'playwright');
const io = path.join(root, 'tests/ui/fantaUxService.ts');
// Keep "prima" reproducible on the review branch without checking out files over user changes.
const reference = new Map();
if (mode === 'prima') {
  for (const file of ['components/Leaderboard.tsx','components/TournamentLeaderboard.tsx','components/PublicTournamentDetail.tsx','styles.css']) {
    reference.set(path.join(root,file).replaceAll('\\','/'),
      execFileSync('git',['show','c7e7c7a:FLBP ONLINE/'+file],{cwd:root,encoding:'utf8'}));
  }
}
const server = await createServer({root, configFile:false, envDir:false, envPrefix:[], cacheDir:'.tmp-fanta-ux/vite-cache',
  optimizeDeps:{entries:['tests/ui/fantaUx.html']},
  plugins:[{name:'synthetic-fanta-io',enforce:'pre',resolveId(source){
    if (source.endsWith('/App') || source.endsWith('/fantaSupabaseService') || source.endsWith('/playerAppService')) return io;
  }, transform(_source,id){return reference.get(id.split('?')[0]);}}], server:{host:'127.0.0.1',port:0,hmr:false,watch:null}});
let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({headless:true, ...(process.env.FLBP_BROWSER_EXECUTABLE ? {executablePath:process.env.FLBP_BROWSER_EXECUTABLE} : {})});
  for (const width of [375,390,1440]) {
    const context = await browser.newContext({viewport:{width,height:width===1440?960:844}, locale:'it-IT',serviceWorkers:'block',reducedMotion:'reduce'});
    const external = [], errors = [], warnings = [];
    await context.route('**/*',r => new URL(r.request().url()).origin === origin ? r.continue() : (external.push(r.request().url()),r.abort()));
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2026-11-20T18:00:00+01:00'));
    page.setDefaultTimeout(15000);
    page.setDefaultNavigationTimeout(60000);
    page.on('pageerror', e => {errors.push(String(e)); console.error(e.message);});
    page.on('console', m => {if(m.type()==='error') errors.push(m.text()); if(m.type()==='warning') warnings.push(m.text());});
    const go = query => page.goto(origin+'/tests/ui/fantaUx.html?'+query);
    const shot = async name => {
      await page.evaluate(() => window.scrollTo(0,0));
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({path:path.join(out,name+'.png'),fullPage:true,animations:'disabled',caret:'hide'});
      console.log(width,name);
    };
    if (mode === 'fanta') await auditFanta({page,go,shot:name=>shot(name+'-'+width),width});
    else for(const view of ['storica','live','archivio']){
      const prefix = 'classifica-'+view+'-'+width+'-';
      await go('view='+view);
      if(view !== 'storica'){
        await page.locator('table:visible').first().waitFor();
        console.log('Gironi',width,await page.locator('table:visible thead th').allTextContents());
        if (mode === 'prima' && view === 'live') await shot('gironi-'+width);
        await page.getByRole('button',{name:'Marcatori',exact:true}).click();
      }
      const table = page.locator('table:visible').first();
      const player = page.getByRole('button',{name:/Ada Ambra/i}).first();
      await player.waitFor();
      console.log(view,width,'intestazioni visibili',await page.locator('table:visible thead th').allTextContents());
      if(mode==='prima'){ await shot(prefix+'prima'); continue; }
      if(width>=640){
        assert.equal(await page.getByRole('button',{name:'Un solo valore',exact:true}).count(),0);
        await table.waitFor(); await shot(prefix+'dopo'); continue;
      }
      const all = page.getByRole('button',{name:'Tutti i dati',exact:true});
      const one = page.getByRole('button',{name:'Un solo valore',exact:true});
      if(view==='storica') assert.equal(await all.getAttribute('aria-pressed'),'true');
      else assert.equal(await one.getAttribute('aria-pressed'),'true','preferenza condivisa tra classifiche');
      await all.click(); await table.waitFor(); await shot(prefix+'tutti-dopo');
      const first = table.locator('tbody tr').first().locator('td');
      const x = async i => (await first.nth(i).boundingBox()).x;
      const start = [await x(0),await x(1),await x(2)];
      const scroll = await table.evaluate(el=>{el.parentElement.scrollLeft=el.scrollWidth;return el.parentElement.scrollLeft;});
      assert(scroll>100);
      assert(Math.abs(start[0]-await x(0))<2 && Math.abs(start[1]-await x(1))<2 && await x(2)<start[2]-70, 'due colonne fisse');
      await shot(prefix+'destra-dopo');
      const sort = page.getByRole('combobox',{name:/ordin/i}).last();
      await table.getByRole('button',{name:'Soffi',exact:true}).click();
      assert.equal(await sort.inputValue(),'soffi');
      await player.click(); await page.getByRole('button',{name:/indietro|torna/i}).last().click();
      await one.click(); await sort.selectOption('avgPoints');
      assert.equal(await page.locator('table:visible').count(),0);
      assert.match(await player.innerText(),/\d/);
      await shot(prefix+'singolo-dopo');
      await player.click(); await page.getByRole('button',{name:/indietro|torna/i}).last().click();
      await page.reload();
      if(view!=='storica') await page.getByRole('button',{name:'Marcatori',exact:true}).click();
      assert.equal(await one.getAttribute('aria-pressed'),'true','persistenza dopo reload');
    }
    assert.deepEqual(external,[]); assert.deepEqual(errors,[]);
    console.log('Console warnings',width,[...new Set(warnings)]);
    await context.close();
  }
} finally { await browser?.close(); await server.close(); }
