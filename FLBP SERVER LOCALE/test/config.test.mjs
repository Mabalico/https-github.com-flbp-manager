import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadConfig, validateOperationalConfig } from '../src/config.mjs';

const operationalConfig = (webDist) => ({
  adminToken: 'x'.repeat(32),
  supabaseUrl: '',
  supabaseServiceRoleKey: '',
  secondaryBackupDir: '',
  dataDir: path.resolve('data'),
  requireSecondaryBackup: false,
  publicUrl: '',
  webDist,
});

test('operational validation rejects the legacy FLBP LOCALE frontend', () => {
  const errors = validateOperationalConfig(operationalConfig(path.resolve('..', 'FLBP LOCALE', 'dist')));
  assert.ok(errors.some((message) => message.includes('FLBP LOCALE')));
});

test('operational validation accepts the canonical FLBP ONLINE frontend', () => {
  const errors = validateOperationalConfig(operationalConfig(path.resolve('..', 'FLBP ONLINE', 'dist')));
  assert.deepEqual(errors, []);
});

test('Supabase sends from the PC are paced at least two minutes apart, even with an older .env', () => {
  const keys = ['FLBP_PUBLIC_LIVE_INTERVAL_MS', 'FLBP_OUTBOX_FLUSH_INTERVAL_MS'];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    for (const key of keys) delete process.env[key];
    let config = loadConfig();
    assert.equal(config.publicLiveIntervalMs, 120_000);
    assert.equal(config.outboxFlushIntervalMs, 120_000);
    for (const key of keys) process.env[key] = '15000';
    config = loadConfig();
    assert.equal(config.publicLiveIntervalMs, 120_000);
    assert.equal(config.outboxFlushIntervalMs, 120_000);
    for (const key of keys) process.env[key] = '300000';
    config = loadConfig();
    assert.equal(config.publicLiveIntervalMs, 300_000);
    assert.equal(config.outboxFlushIntervalMs, 300_000);
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});
