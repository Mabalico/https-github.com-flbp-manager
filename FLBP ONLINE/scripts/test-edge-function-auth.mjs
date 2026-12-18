import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Every Edge Function runs with the gateway JWT check off (supabase/config.toml):
// Supabase requires that before a project moves to asymmetric JWT signing keys.
// The admin functions must therefore reject callers in their own code, before
// they read the request body or touch any data.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ts = createRequire(path.join(root, 'package.json'))('typescript');
let passes = 0;
const check = async (label, run) => { await run(); passes++; console.log(`PASS: ${label}`); };

const ADMIN = { id: 'admin-user' };
const USERS = { 'admin-token': ADMIN, 'player-token': { id: 'player-user' } };
const ALERT = { workspaceId: 'workspace', targetUserId: 'target-user', candidatePlayerName: 'Giocatore Prova' };

const loadFunction = (file) => {
  const state = {};
  const reset = () => Object.assign(state, { getUser: [], tables: [], bodyRead: false, operations: 0 });
  reset();
  const query = (table) => {
    const filters = {};
    const result = () => (table === 'admin_users'
      ? { data: filters.user_id === ADMIN.id ? { user_id: ADMIN.id } : null, error: null }
      : { data: [], error: null });
    const builder = {
      select: () => builder,
      eq: (column, value) => { filters[column] = value; return builder; },
      maybeSingle: async () => result(),
      single: async () => result(),
      then: (resolve, reject) => Promise.resolve(result()).then(resolve, reject),
    };
    return builder;
  };
  const client = {
    auth: {
      getUser: async (token) => {
        state.getUser.push(token);
        const user = USERS[token] || null;
        return { data: { user }, error: user ? null : { message: 'invalid JWT' } };
      },
    },
    from: (table) => { state.tables.push(table); return query(table); },
  };
  const modules = {
    'https://deno.land/std@0.224.0/http/server.ts': { serve: (fn) => { state.handler = fn; } },
    'https://esm.sh/@supabase/supabase-js@2.57.4': { createClient: () => client },
    'https://esm.sh/jose@5.9.6': { SignJWT: class {}, importPKCS8: async () => ({}) },
    './operations.ts': {
      runDatabaseBackupOperation: async () => { state.operations++; return { ok: true }; },
      BackupOperationError: class extends Error {},
    },
  };
  const env = { SUPABASE_URL: 'https://invalid.test', FLBP_SUPABASE_SECRET_KEY: 'fixture-secret-key' };
  const context = {
    exports: {},
    require: (id) => {
      if (!(id in modules)) throw new Error('Unexpected import: ' + id);
      return modules[id];
    },
    Deno: { env: { get: (name) => env[name] } },
    Response, Headers, URL, TextEncoder, TextDecoder, console, crypto: globalThis.crypto,
    fetch: async () => { throw new Error('Network access is not allowed in this test'); },
  };
  const source = fs.readFileSync(file, 'utf8');
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, context);
  assert.equal(typeof state.handler, 'function', 'the function must register a request handler');
  const call = async (token, body) => {
    reset();
    const response = await state.handler({
      method: 'POST',
      headers: new Headers(token ? { Authorization: `Bearer ${token}` } : {}),
      json: async () => { state.bodyRead = true; return body; },
    });
    return { status: response.status, body: await response.json() };
  };
  return { state, call };
};

for (const edition of ['FLBP ONLINE', 'FLBP LOCALE']) {
  const editionRoot = path.resolve(root, '..', edition);
  const functionsDir = path.join(editionRoot, 'supabase/functions');

  await check(`${edition}: every Edge Function has the gateway JWT check off`, async () => {
    const config = fs.readFileSync(path.join(editionRoot, 'supabase/config.toml'), 'utf8');
    const names = fs.readdirSync(functionsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(functionsDir, entry.name, 'index.ts')))
      .map((entry) => entry.name);
    assert.ok(names.length >= 4);
    for (const name of names) {
      assert.match(config, new RegExp(`\\[functions\\.${name}\\]\\s*\\r?\\nverify_jwt = false`), name);
    }
  });

  const backup = loadFunction(path.join(functionsDir, 'database-backup-admin/index.ts'));
  await check(`${edition}: database-backup-admin rejects callers before any work`, async () => {
    for (const [token, status] of [[null, 401], ['expired-token', 401], ['player-token', 403]]) {
      const result = await backup.call(token, { action: 'capabilities' });
      assert.equal(result.status, status, String(token));
      assert.equal(result.body.ok, false);
      assert.equal(backup.state.bodyRead, false);
      assert.equal(backup.state.operations, 0);
      assert.deepEqual(backup.state.tables, token === 'player-token' ? ['admin_users'] : []);
    }
    assert.deepEqual((await backup.call(null, {})).status, 401);
    assert.deepEqual(backup.state.getUser, [], 'a request without a token must not reach Supabase Auth');
  });
  await check(`${edition}: database-backup-admin serves a verified admin`, async () => {
    const result = await backup.call('admin-token', { action: 'capabilities' });
    assert.equal(result.status, 200);
    assert.equal(backup.state.operations, 1);
  });

  const alert = loadFunction(path.join(functionsDir, 'player-alias-alert/index.ts'));
  await check(`${edition}: player-alias-alert rejects callers before reading the request`, async () => {
    for (const [token, body, status] of [[null, {}, 401], [null, ALERT, 401], ['expired-token', ALERT, 401], ['player-token', {}, 403], ['player-token', ALERT, 403]]) {
      const result = await alert.call(token, body);
      assert.equal(result.status, status, `${token} ${JSON.stringify(body)}`);
      assert.equal(result.body.ok, false);
      assert.equal(alert.state.bodyRead, false);
      assert.deepEqual(alert.state.tables, token === 'player-token' ? ['admin_users'] : []);
    }
  });
  await check(`${edition}: player-alias-alert serves a verified admin`, async () => {
    assert.equal((await alert.call('admin-token', {})).status, 400);
    const result = await alert.call('admin-token', ALERT);
    assert.equal(result.status, 200);
    assert.equal(result.body.code, 'no_device');
    assert.deepEqual(alert.state.tables, ['admin_users', 'player_app_devices']);
  });
}

console.log(`Edge Function auth checks passed: ${passes}`);
