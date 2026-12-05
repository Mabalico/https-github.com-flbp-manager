import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.FLBP_PLAYWRIGHT_MODULE || 'playwright');
const server = await createServer({
  root, configFile: false, envDir: false, envPrefix: [], cacheDir: '.tmp-account-review/vite',
  optimizeDeps: { entries: ['tests/ui/accountReview.html'] },
  server: { host: '127.0.0.1', port: 0, hmr: false },
  plugins: [{
    name: 'account-review-fixture', enforce: 'pre',
    resolveId(source, importer) {
      if (importer?.replaceAll('\\', '/').endsWith('/AccountsSubTab.tsx') && source.endsWith('/supabaseRest')) {
        return path.join(root, 'tests/ui/accountReviewIO.ts');
      }
    },
  }],
});
let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  const dir = path.join(root, 'docs/screenshots/account-review');
  await mkdir(dir, {recursive: true});
  browser = await chromium.launch({ executablePath: process.env.FLBP_BROWSER_EXECUTABLE || undefined });
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'it-IT', serviceWorkers: 'block' });
    const errors = [];
    await context.route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.continue() : (errors.push(route.request().url()), route.abort()));
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(origin + '/tests/ui/accountReview.html', {timeout: 90000});
    const list = page.getByText('Elenco account', {exact: true}).locator('../../..');
    await list.getByText('Possibile alias (1)', {exact: true}).waitFor();
    await list.getByText('Segnalazione (1)', {exact: true}).first().waitFor();
    assert.equal(await list.getByText('Da integrare (1)', {exact: true}).count(), 2);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const clip = await list.evaluate(el => {
      const top = el.getBoundingClientRect().top + scrollY;
      const buttons = el.querySelectorAll('button');
      const bottom = buttons[buttons.length - 1].getBoundingClientRect().bottom + scrollY;
      return { x: 0, y: Math.floor(top), width: innerWidth, height: Math.ceil(bottom - top) + 22 };
    });
    await page.screenshot({path: path.join(dir, 'elenco-' + width + '.png'), clip, fullPage: true});

    if (width === 390) await list.getByRole('button', {name:'Mostra solo questi'}).click();
    await list.getByRole('button', {name: /alba@example\.test/}).click();
    await page.getByRole('button', {name:'Integra account', exact:true}).click();
    assert(await page.getByRole('button', {name:'Integrazione in corso…'}).isDisabled());
    await page.getByRole('status').filter({hasText:'Account integrati correttamente'}).waitFor();
    const merged = list.getByRole('button', {name:/2 account collegati/});
    if (width === 390) {
      await list.getByText('Da integrare (1)', {exact:true}).first().waitFor({state:'detached'});
      assert.equal(await merged.count(), 0);
      await page.getByRole('button', {name:'Ignora', exact:true}).click();
      await list.getByRole('button', {name:/lea@example\.test/}).waitFor({state:'detached'});
      await list.getByRole('button', {name:'Tutti',exact:true}).click();
    }
    await merged.waitFor();
    assert.match(await merged.innerText(), /alba\.due@example\.test/);
    const catalog = await page.evaluate(async () => (await import('/tests/ui/accountReviewIO.ts')).pullAdminPlayerAccounts());
    assert.equal(catalog.find(row => row.user_id === 'b').canonical_player_id, 'storico_prisma_2000-01-01');
    if (width === 1440) {
      await list.getByRole('button', {name:'Mostra solo questi'}).click();
      page.once('dialog', dialog => dialog.accept());
      await page.getByRole('button', {name:'Unisci profili', exact:true}).click();
      await list.getByRole('button', {name:/lea@example\.test/}).waitFor({state:'detached'});
    }
    const previewKey = await page.evaluate(async () => {
      const service = await import('/services/playerAppService.ts');
      const { coerceAppState } = await import('/services/storageService.ts');
      const email = 'anteprima@example.test';
      const account = service.registerPlayerPreviewAccount(email, 'test-account');
      service.updatePlayerPreviewAccountAdmin(account.accountId, {
        email, firstName:'Alba', lastName:'Prisma', birthDate:'2000-01-01', canonicalPlayerId:'storico_prisma_2000-01-01',
      });
      return service.listPlayerPreviewAccountsAdminRows(coerceAppState({})).find(row => row.email === email)?.canonicalPlayerId;
    });
    assert.equal(previewKey, 'storico_prisma_2000-01-01');
    assert.deepEqual(errors, []);
    console.log('PASS account integration, review badges and selection at ' + width + 'px');
    await context.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
