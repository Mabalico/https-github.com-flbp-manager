import path from 'node:path';
import process from 'node:process';

try {
  process.loadEnvFile(path.resolve(process.cwd(), '.env'));
} catch {
  // .env is optional for tests and the first-run status page.
}

const intFromEnv = (name, fallback, min, max) => {
  const parsed = Number.parseInt(String(process.env[name] || ''), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
};

const csvFromEnv = (name, fallback = []) => {
  const raw = String(process.env[name] || '').trim();
  if (!raw) return fallback;
  return raw.split(',').map((item) => item.trim()).filter(Boolean);
};

const boolFromEnv = (name, fallback = false) => {
  const raw = String(process.env[name] ?? '').trim().toLowerCase();
  if (!raw) return fallback;
  return ['1', 'true', 'yes', 'si', 'sì', 'on'].includes(raw);
};

export const loadConfig = (overrides = {}) => {
  const cwd = process.cwd();
  // 0 disables the automatic close; any other value is at least ten minutes.
  const autoDeactivateIdleMs = intFromEnv('FLBP_AUTO_DEACTIVATE_IDLE_MS', 21_600_000, 0, 604_800_000);
  return {
    host: process.env.FLBP_HOST || '0.0.0.0',
    port: intFromEnv('FLBP_PORT', 8787, 1, 65535),
    workspaceId: String(process.env.FLBP_WORKSPACE_ID || 'default').trim() || 'default',
    dataDir: path.resolve(cwd, process.env.FLBP_DATA_DIR || './data'),
    secondaryBackupDir: String(process.env.FLBP_SECONDARY_BACKUP_DIR || '').trim()
      ? path.resolve(cwd, String(process.env.FLBP_SECONDARY_BACKUP_DIR).trim())
      : '',
    requireSecondaryBackup: boolFromEnv('FLBP_REQUIRE_SECONDARY_BACKUP', false),
    secondaryBackupRetention: intFromEnv('FLBP_SECONDARY_BACKUP_RETENTION', 24, 2, 500),
    secondaryBackupIntervalMs: intFromEnv('FLBP_SECONDARY_BACKUP_INTERVAL_MS', 300_000, 60_000, 86_400_000),
    webDist: path.resolve(cwd, process.env.FLBP_WEB_DIST || '../FLBP ONLINE/dist'),
    adminToken: String(process.env.FLBP_LOCAL_ADMIN_TOKEN || '').trim(),
    allowedOrigins: csvFromEnv('FLBP_ALLOWED_ORIGINS', [
      'http://localhost:8787',
      'http://127.0.0.1:8787',
    ]),
    publicUrl: String(process.env.FLBP_LOCAL_PUBLIC_URL || '').trim().replace(/\/$/, ''),
    supabaseUrl: String(process.env.SUPABASE_URL || '').trim().replace(/\/$/, ''),
    // Only the secret API key (sb_secret_...) is read. The legacy
    // SUPABASE_SERVICE_ROLE_KEY variable (a JWT key) is no longer used.
    supabaseServiceRoleKey: String(process.env.SUPABASE_SECRET_KEY || '').trim(),
    fullBackupIntervalMs: intFromEnv('FLBP_FULL_BACKUP_INTERVAL_MS', 1_800_000, 60_000, 86_400_000),
    // The public site reads the live state about every two minutes, so sending
    // it more often only spends Supabase Disk IO. Lower values, including the
    // 15000 written in older .env files, are raised to this two-minute minimum.
    publicLiveIntervalMs: intFromEnv('FLBP_PUBLIC_LIVE_INTERVAL_MS', 120_000, 120_000, 600_000),
    supabaseRequestTimeoutMs: intFromEnv('FLBP_SUPABASE_REQUEST_TIMEOUT_MS', 15_000, 5_000, 120_000),
    supabaseTransitionTimeoutMs: intFromEnv('FLBP_SUPABASE_TRANSITION_TIMEOUT_MS', 60_000, 10_000, 300_000),
    // Same two-minute minimum for the journal; a full batch is still sent at once.
    outboxFlushIntervalMs: intFromEnv('FLBP_OUTBOX_FLUSH_INTERVAL_MS', 120_000, 120_000, 600_000),
    outboxBatchMaxOperations: intFromEnv('FLBP_OUTBOX_BATCH_MAX_OPERATIONS', 25, 1, 100),
    outboxBatchMaxBytes: intFromEnv('FLBP_OUTBOX_BATCH_MAX_BYTES', 524_288, 16_384, 5_242_880),
    heartbeatIntervalMs: intFromEnv('FLBP_HEARTBEAT_INTERVAL_MS', 15_000, 5_000, 120_000),
    leaseTtlSeconds: intFromEnv('FLBP_LEASE_TTL_SECONDS', 60, 30, 300),
    historyRetentionDays: intFromEnv('FLBP_HISTORY_RETENTION_DAYS', 90, 7, 3650),
    historyMinVersions: intFromEnv('FLBP_HISTORY_MIN_VERSIONS', 2_000, 100, 100_000),
    nodeId: String(process.env.FLBP_NODE_ID || '').trim(),
    idleBackupMs: intFromEnv('FLBP_IDLE_BACKUP_MS', 300_000, 60_000, 3_600_000),
    // An archive (or another change outside the live row) reaches the public
    // site only with the full snapshot: back it up after this short delay, at
    // most once per interval, instead of waiting for the idle or periodic backup.
    archiveBackupDelayMs: intFromEnv('FLBP_ARCHIVE_BACKUP_DELAY_MS', 5_000, 1_000, 300_000),
    archiveBackupMinIntervalMs: intFromEnv('FLBP_ARCHIVE_BACKUP_MIN_INTERVAL_MS', 60_000, 10_000, 3_600_000),
    archiveBackupMaxAttempts: intFromEnv('FLBP_ARCHIVE_BACKUP_MAX_ATTEMPTS', 5, 1, 20),
    autoDeactivateIdleMs: autoDeactivateIdleMs === 0 ? 0 : Math.max(autoDeactivateIdleMs, 600_000),
    autoDeactivateRetryMs: intFromEnv('FLBP_AUTO_DEACTIVATE_RETRY_MS', 900_000, 60_000, 86_400_000),
    idleCheckIntervalMs: intFromEnv('FLBP_IDLE_CHECK_INTERVAL_MS', 60_000, 10_000, 600_000),
    ...overrides,
  };
};

export const validateOperationalConfig = (config) => {
  const errors = [];
  const webDistSegments = path.resolve(config.webDist).split(path.sep).map((part) => part.toLowerCase());
  if (!config.adminToken || config.adminToken.length < 32) {
    errors.push('FLBP_LOCAL_ADMIN_TOKEN deve contenere almeno 32 caratteri.');
  }
  if (!!config.supabaseUrl !== !!config.supabaseServiceRoleKey) {
    errors.push('SUPABASE_URL e SUPABASE_SECRET_KEY devono essere configurati insieme.');
  }
  if (config.supabaseServiceRoleKey && !config.supabaseServiceRoleKey.startsWith('sb_secret_')) {
    errors.push('SUPABASE_SECRET_KEY deve essere una Secret key sb_secret_...: la vecchia chiave service_role non è più accettata.');
  }
  if (config.secondaryBackupDir && path.resolve(config.secondaryBackupDir) === path.resolve(config.dataDir)) {
    errors.push('FLBP_SECONDARY_BACKUP_DIR deve essere diverso da FLBP_DATA_DIR e preferibilmente su un altro disco.');
  }
  if (config.requireSecondaryBackup && !config.secondaryBackupDir) {
    errors.push('FLBP_REQUIRE_SECONDARY_BACKUP=1 richiede FLBP_SECONDARY_BACKUP_DIR su un secondo disco.');
  }
  if (config.requireSecondaryBackup && config.secondaryBackupDir && path.parse(path.resolve(config.secondaryBackupDir)).root.toLowerCase() === path.parse(path.resolve(config.dataDir)).root.toLowerCase()) {
    errors.push('FLBP_SECONDARY_BACKUP_DIR deve appartenere a un volume fisico diverso da FLBP_DATA_DIR.');
  }
  if (webDistSegments.includes('flbp locale')) {
    errors.push('FLBP_WEB_DIST punta alla copia legacy "FLBP LOCALE": usare esclusivamente la build canonica in "FLBP ONLINE/dist".');
  }
  try {
    if (config.publicUrl && new URL(config.publicUrl).protocol !== 'https:') {
      errors.push('FLBP_LOCAL_PUBLIC_URL deve essere HTTPS.');
    }
  } catch {
    errors.push('FLBP_LOCAL_PUBLIC_URL non è un URL valido.');
  }
  return errors;
};
