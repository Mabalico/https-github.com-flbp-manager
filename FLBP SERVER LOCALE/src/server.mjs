import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { loadConfig, validateOperationalConfig } from './config.mjs';
import { LocalStore, VersionConflictError } from './store.mjs';
import { preserveAuthoritativeRefereeReports, resolveRefereeSecret } from './statePatch.mjs';
import { SupabaseSync } from './supabaseSync.mjs';
import { controlPage, controlPageScript } from './controlPage.mjs';
import { installRuntimeLogging } from './runtimeLogger.mjs';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const MAX_BODY_BYTES = 12 * 1024 * 1024;
const RATE_WINDOW_MS = 60_000;

const safeEqual = (left, right) => {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
};

const readBody = (request) => new Promise((resolve, reject) => {
  const chunks = [];
  let size = 0;
  request.on('data', (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      reject(Object.assign(new Error('Payload troppo grande'), { statusCode: 413 }));
      request.destroy();
      return;
    }
    chunks.push(chunk);
  });
  request.on('end', () => {
    try {
      resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
    } catch {
      reject(Object.assign(new Error('JSON non valido'), { statusCode: 400 }));
    }
  });
  request.on('error', reject);
});

const sendJson = (response, status, body, extraHeaders = {}) => {
  const raw = Buffer.from(JSON.stringify(body));
  const acceptsGzip = String(response.flbpAcceptEncoding || '').includes('gzip');
  const payload = acceptsGzip && raw.length >= 1024 ? zlib.gzipSync(raw, { level: 6 }) : raw;
  const { vary: extraVary, ...headers } = extraHeaders;
  const vary = [payload !== raw ? 'Accept-Encoding' : '', extraVary || ''].filter(Boolean).join(', ');
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...(payload !== raw ? { 'content-encoding': 'gzip' } : {}),
    ...headers,
    ...(vary ? { vary } : {}),
  });
  response.end(payload);
};

const operationId = (body) => {
  const value = String(body?.operationId || body?.operation_id || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(value)) {
    throw Object.assign(new Error('operationId obbligatorio: massimo 200 caratteri alfanumerici, punto, trattino, due punti o underscore.'), {
      statusCode: 400,
      code: 'FLBP_INVALID_OPERATION',
    });
  }
  return value;
};

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// Identità del client usata dai limiti di frequenza. Dietro cloudflared ogni richiesta
// arriva dal loopback: solo in quel caso l'IP reale è in cf-connecting-ip (Cloudflare
// sovrascrive l'header del client). Da qualsiasi altro indirizzo l'header viene ignorato,
// così un client LAN non può scegliersi l'identità. Un valore che non è un IP è ignorato.
export const clientIdentity = (request) => {
  const remoteAddress = String(request.socket?.remoteAddress || 'unknown').toLowerCase();
  if (LOOPBACK_ADDRESSES.has(remoteAddress)) {
    const tunnelClient = String(request.headers?.['cf-connecting-ip'] || '').trim().toLowerCase();
    if (net.isIP(tunnelClient)) return `tunnel:${tunnelClient}`;
  }
  return remoteAddress;
};

const parseRequestUrl = (request) => {
  try {
    const host = request.headers.host || 'localhost';
    // Host is an authority, not a URL: reject credentials and path/query parts
    // that URL() would otherwise silently accept as part of the base URL.
    if (/[\s\\/?#@]/.test(host)) throw new Error('Invalid Host');
    return new URL(request.url || '/', `http://${host}`);
  } catch {
    throw Object.assign(new Error('Host o URL della richiesta non valido.'), {
      statusCode: 400,
      code: 'FLBP_INVALID_REQUEST_URL',
    });
  }
};

export const createLocalServer = (overrides = {}) => {
  const config = loadConfig(overrides);
  const store = new LocalStore({ dataDir: config.dataDir, workspaceId: config.workspaceId, filename: overrides.databaseFilename || 'flbp-local.sqlite' });
  const sync = new SupabaseSync(config, store);
  const configErrors = validateOperationalConfig(config);
  let heartbeatTimer = null;
  let backupTimer = null;
  let publicLiveTimer = null;
  let secondaryBackupTimer = null;
  let heartbeatLoopInFlight = null;
  let secondaryBackupChain = Promise.resolve();
  let durableWriteChain = Promise.resolve();
  let secondaryBackedVersion = 0;
  let activationInFlight = false;
  // Last durable write (Admin, referee, recovery) or activation. Drives the
  // idle cloud backup and the automatic close of a forgotten local mode.
  let lastActivityAt = Date.now();
  let idleTimer = null;
  let idleMaintenanceInFlight = false;
  let autoDeactivateRetryAt = 0;
  let secondaryWarning = null;
  if (config.secondaryBackupDir) {
    try {
      const reusable = store.findReusableSecondaryBackup(config.secondaryBackupDir);
      secondaryBackedVersion = Number(reusable?.version || 0);
    } catch {
      // Missing/unreadable media is handled fail-closed before the next write.
    }
  }
  const localAdminSessions = new Map();
  const localAdminSessionTtlMs = 12 * 60 * 60 * 1000;
  const rateBuckets = new Map();
  let maintenanceTimer = null;

  const cleanupEphemeralState = () => {
    const now = Date.now();
    for (const [token, expiresAt] of localAdminSessions) {
      if (Number(expiresAt || 0) <= now) localAdminSessions.delete(token);
    }
    for (const [key, bucket] of rateBuckets) {
      if (Number(bucket?.resetAt || 0) <= now) rateBuckets.delete(key);
    }
  };

  // Il suffisso non deve mai derivare da dati scelti dal client (es. body.tournamentId):
  // cambiandolo a ogni tentativo si otterrebbe un bucket nuovo e il limite non scatterebbe.
  const rateLimitKey = (request, bucketName, suffix = '') => `${bucketName}:${clientIdentity(request)}:${String(suffix || '').slice(0, 160)}`;

  const rateLimitError = (bucket, now) => Object.assign(new Error('Troppe richieste: riprova tra poco.'), {
    statusCode: 429,
    code: 'FLBP_RATE_LIMITED',
    retryAfter: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
  });

  const consumeRateLimit = (request, bucketName, limit, suffix = '') => {
    const now = Date.now();
    const key = rateLimitKey(request, bucketName, suffix);
    let bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) bucket = { count: 0, resetAt: now + RATE_WINDOW_MS };
    bucket.count += 1;
    rateBuckets.set(key, bucket);
    if (bucket.count > limit) throw rateLimitError(bucket, now);
  };

  // Rifiuta, senza consumare, quando il bucket è già esaurito. Serve alle rotte che
  // contano solo i tentativi falliti: senza questo controllo preventivo, a limite
  // esaurito solo la password sbagliata riceverebbe 429 e quella giusta passerebbe.
  const assertRateLimitOpen = (request, bucketName, limit, suffix = '') => {
    const now = Date.now();
    const bucket = rateBuckets.get(rateLimitKey(request, bucketName, suffix));
    if (bucket && bucket.resetAt > now && bucket.count >= limit) throw rateLimitError(bucket, now);
  };

  const requireJsonRequest = (request) => {
    const contentType = String(request.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
    if (contentType !== 'application/json') {
      throw Object.assign(new Error('Content-Type application/json obbligatorio.'), {
        statusCode: 415,
        code: 'FLBP_JSON_REQUIRED',
      });
    }
  };

  const originHeaders = (request) => {
    const origin = String(request.headers.origin || '');
    if (!origin) return {};
    const host = String(request.headers.host || '').trim().toLowerCase();
    const normalizedOrigin = origin.trim().toLowerCase();
    const isSameServerOrigin = !!host
      && (normalizedOrigin === `http://${host}` || normalizedOrigin === `https://${host}`);
    // Direct LAN/tunnel navigation is same-origin and must keep working when
    // Internet is unavailable even if the PC received a different DHCP IP.
    if (!isSameServerOrigin && !config.allowedOrigins.includes(origin)) return null;
    return { 'access-control-allow-origin': origin, vary: 'Origin' };
  };

  const isTrustedLoopbackRequest = (request) => {
    const remoteAddress = String(request.socket?.remoteAddress || '').toLowerCase();
    const host = String(request.headers.host || '').trim().toLowerCase();
    const forwarded = request.headers['cf-connecting-ip'] || request.headers['x-forwarded-for'] || request.headers.forwarded;
    const loopbackAddress = remoteAddress === '127.0.0.1' || remoteAddress === '::1' || remoteAddress === '::ffff:127.0.0.1';
    const loopbackHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host);
    return loopbackAddress && loopbackHost && !forwarded;
  };

  const issueLocalAdminSession = () => {
    const token = `local-${crypto.randomBytes(32).toString('base64url')}`;
    const expiresAt = Date.now() + localAdminSessionTtlMs;
    localAdminSessions.set(token, expiresAt);
    return { token, expiresAt: new Date(expiresAt).toISOString() };
  };

  const requireAdmin = (request) => {
    const auth = String(request.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const token = String(request.headers['x-flbp-local-token'] || auth || '');
    if (safeEqual(token, config.adminToken)) return true;
    const expiresAt = Number(localAdminSessions.get(token) || 0);
    if (expiresAt > Date.now()) return true;
    if (token) localAdminSessions.delete(token);
    return false;
  };

  const requireActive = () => {
    if (!store.isActive()) throw Object.assign(new Error('Server locale in standby'), { statusCode: 503 });
  };

  const requireWritable = () => {
    requireActive();
    const transition = store.getTransitionState();
    if (transition !== 'idle') {
      throw Object.assign(new Error('Server locale in transizione: la modifica resta nella coda durevole e verrà ritentata.'), {
        statusCode: 503,
        code: 'FLBP_LOCAL_DRAINING',
      });
    }
  };

  const requireAdminWriter = (request) => store.requireAdminWriterLease(request.headers['x-flbp-writer-id']);

  const noteSecondaryWarning = (error) => {
    const message = error?.message || String(error);
    if (secondaryWarning !== message) console.warn('[secondary-backup]', message);
    secondaryWarning = message;
  };

  const ensureSecondaryTargetAvailable = () => {
    if (!config.secondaryBackupDir) {
      if (config.requireSecondaryBackup) {
        throw Object.assign(new Error('Collega il disco secondario configurato prima di salvare.'), { statusCode: 503, code: 'FLBP_SECONDARY_REQUIRED' });
      }
      return { available: false, disabled: true };
    }
    const dataRoot = path.parse(path.resolve(config.dataDir)).root.toLowerCase();
    const backupRoot = path.parse(path.resolve(config.secondaryBackupDir)).root.toLowerCase();
    if (config.requireSecondaryBackup && dataRoot === backupRoot) {
      throw Object.assign(new Error('La replica deve trovarsi su un volume diverso dal database principale.'), { statusCode: 503, code: 'FLBP_SECONDARY_SAME_VOLUME' });
    }
    try {
      fs.mkdirSync(config.secondaryBackupDir, { recursive: true });
      fs.accessSync(config.secondaryBackupDir, fs.constants.R_OK | fs.constants.W_OK);
      return { available: true };
    } catch {
      const error = Object.assign(new Error('Disco secondario non disponibile o non scrivibile.'), { statusCode: 503, code: 'FLBP_SECONDARY_UNAVAILABLE' });
      if (config.requireSecondaryBackup) throw error;
      // Optional replica: the tournament goes on and the periodic timer copies
      // the current version as soon as the disk is connected again.
      noteSecondaryWarning(error);
      return { available: false, unavailable: true };
    }
  };

  const ensureSecondaryBackup = async (requiredVersion = null) => {
    const target = ensureSecondaryTargetAvailable();
    if (!target.available) return { backedUp: false, disabled: !!target.disabled, unavailable: !!target.unavailable };
    const requested = Number(requiredVersion ?? store.getCurrentMetadata()?.version ?? 0);
    const work = secondaryBackupChain.then(async () => {
      if (secondaryBackedVersion >= requested) return { backedUp: true, version: secondaryBackedVersion, reused: true };
      const result = await store.createSecondaryBackup(config.secondaryBackupDir, config.secondaryBackupRetention);
      if (result.backedUp) secondaryBackedVersion = Math.max(secondaryBackedVersion, Number(result.version || 0));
      if (secondaryBackedVersion < requested) throw new Error(`Replica SQLite secondaria incompleta: richiesta versione ${requested}, copiata ${secondaryBackedVersion}.`);
      return result;
    });
    secondaryBackupChain = work.catch(() => {});
    return work;
  };

  // FLBP_REQUIRE_SECONDARY_BACKUP=1 confirms a write only once the external
  // replica holds it. Otherwise the replica is a safety copy: a missing or
  // failing disk is logged and caught up later, never blocking the tournament.
  const replicateAfterWrite = async (version) => {
    if (config.requireSecondaryBackup) return ensureSecondaryBackup(version);
    try {
      const result = await ensureSecondaryBackup(version);
      if (result?.backedUp) secondaryWarning = null;
      return result;
    } catch (error) {
      noteSecondaryWarning(error);
      return { backedUp: false, error: error?.message || String(error) };
    }
  };

  const runDurableWrite = (work) => {
    const current = durableWriteChain.then(work).then((result) => {
      lastActivityAt = Date.now();
      return result;
    });
    durableWriteChain = current.catch(() => {});
    return current;
  };

  // Tornei passati, Albo d'oro e Classifica Storica del sito Internet leggono
  // lo snapshot pubblico completo, che in modalità locale arriva a Supabase
  // solo con il backup completo. Una modifica fuori dalla riga live (di solito
  // l'archiviazione) lo anticipa a pochi secondi, al massimo una volta per
  // intervallo; i referti non lo fanno partire.
  let archiveBackupTimer = null;
  let archiveBackupRun = null;
  let archiveBackupTarget = 0;
  let archiveBackupAttempts = 0;
  let lastArchiveBackupAt = 0;
  let serverClosed = false;
  const backedUpVersion = () => Number(store.getMeta('last_backup_version', '0')) || 0;
  const resetArchiveBackup = () => {
    archiveBackupTarget = 0;
    archiveBackupAttempts = 0;
  };

  const runArchiveBackup = async () => {
    try {
      if (serverClosed || !store.isActive() || backedUpVersion() >= archiveBackupTarget) {
        resetArchiveBackup();
        return;
      }
      lastArchiveBackupAt = Date.now();
      // During a transition the close itself sends the whole state.
      if (store.getTransitionState() !== 'idle') return;
      // The journal rebuilds the normalized tournament tables, and a verified
      // backup marks the journal as sent: send the journal first.
      await sync.flushOutboxNow();
      if (store.pendingOutboxCount() === 0) {
        try {
          await sync.backupSnapshot();
        } catch (error) {
          console.error('[archive-backup]', error?.message || String(error));
        }
      }
      if (serverClosed || backedUpVersion() >= archiveBackupTarget) {
        resetArchiveBackup();
        return;
      }
      archiveBackupAttempts += 1;
      if (archiveBackupAttempts >= config.archiveBackupMaxAttempts) {
        console.error(`[archive-backup] archivio non ancora sul sito dopo ${archiveBackupAttempts} tentativi: lo porterà il prossimo backup completo.`);
        resetArchiveBackup();
      }
    } catch (error) {
      console.error('[archive-backup]', error?.message || String(error));
      resetArchiveBackup();
    }
  };

  const scheduleArchiveBackup = (version) => {
    if (serverClosed || !sync.isConfigured()) return;
    archiveBackupTarget = Math.max(archiveBackupTarget, Number(version) || 0);
    if (archiveBackupTimer || archiveBackupRun) return;
    const waitMs = Math.max(config.archiveBackupDelayMs, lastArchiveBackupAt + config.archiveBackupMinIntervalMs - Date.now());
    archiveBackupTimer = setTimeout(() => {
      archiveBackupTimer = null;
      archiveBackupRun = runArchiveBackup().finally(() => {
        archiveBackupRun = null;
        // A commit during the run, or a failed attempt, waits for the next slot.
        if (archiveBackupTarget > 0) scheduleArchiveBackup(archiveBackupTarget);
      });
    }, waitMs);
    archiveBackupTimer.unref?.();
  };

  const deactivateLocalMode = async () => {
    const currentTransition = store.getTransitionState();
    if (!store.isActive() && currentTransition === 'idle') return { alreadyInactive: true };
    if (sync.isConfigured()) {
      const heartbeat = await sync.heartbeat({ force: true });
      if (!heartbeat?.accepted) throw new Error('Supabase non ha confermato la leadership locale: disattivazione non avviata.');
    }
    store.setTransitionState('deactivating');
    try {
      const result = await sync.deactivate();
      store.setTransitionState('idle');
      return { result };
    } catch (error) {
      // Persistita in SQLite: anche dopo un crash/riavvio nessuna nuova
      // scrittura viene accettata finché l'esito remoto non è risolto.
      store.setTransitionState('deactivation-error');
      throw error;
    }
  };

  // A forgotten "Chiudi modalità locale" must not lock the online Admin. After a
  // short pause the whole local state goes into the cloud snapshot, so a PC
  // switched off later loses nothing when the site reclaims control; after a
  // long pause with no writes the server closes local mode by itself.
  let idleBackupRetryAt = 0;
  const runIdleMaintenance = async () => {
    if (idleMaintenanceInFlight || !store.isActive() || !sync.isConfigured()) return;
    idleMaintenanceInFlight = true;
    try {
      const now = Date.now();
      const idleMs = now - lastActivityAt;
      const transition = store.getTransitionState();
      const version = Number(store.getCurrentMetadata()?.version || 0);
      const backedUpVersion = Number(store.getMeta('last_backup_version', '0')) || 0;
      if (transition === 'idle' && idleMs >= config.idleBackupMs && version > backedUpVersion && now >= idleBackupRetryAt) {
        try {
          await sync.backupSnapshot();
        } catch (error) {
          idleBackupRetryAt = now + config.autoDeactivateRetryMs;
          console.error('[idle-backup]', error?.message || String(error));
        }
      }
      if (config.autoDeactivateIdleMs > 0 && idleMs >= config.autoDeactivateIdleMs
        && (transition === 'idle' || transition === 'deactivation-error')
        && now >= autoDeactivateRetryAt) {
        try {
          await runDurableWrite(() => deactivateLocalMode());
          console.log(`[auto-close] modalità locale chiusa dopo ${Math.round(idleMs / 60_000)} minuti senza modifiche`);
        } catch (error) {
          autoDeactivateRetryAt = Date.now() + config.autoDeactivateRetryMs;
          console.error('[auto-close]', error?.message || String(error));
        }
      }
    } finally {
      idleMaintenanceInFlight = false;
    }
  };

  const runBackgroundHeartbeat = (label) => {
    if (heartbeatLoopInFlight) return heartbeatLoopInFlight;
    const work = Promise.resolve()
      .then(() => sync.heartbeat())
      .catch((error) => console.error(label, error.message))
      .finally(() => {
        if (heartbeatLoopInFlight === work) heartbeatLoopInFlight = null;
      });
    heartbeatLoopInFlight = work;
    return work;
  };

  const startTimers = () => {
    const firstStart = !heartbeatTimer && !backupTimer;
    if (!heartbeatTimer) heartbeatTimer = setInterval(() => void runBackgroundHeartbeat('[heartbeat]'), config.heartbeatIntervalMs);
    if (!backupTimer) backupTimer = setInterval(() => {
      if (store.isActive()) void (async () => {
        // Nothing changed since the last verified copy: do not rewrite the
        // same state on Supabase every half hour while the PC sits idle.
        const version = Number(store.getCurrentMetadata()?.version || 0);
        if (version <= backedUpVersion() && store.pendingOutboxCount() === 0) return;
        const cloudBackup = await sync.backupSnapshot();
        const secondary = await replicateAfterWrite(store.getCurrent()?.version);
        if (cloudBackup?.backedUp && cloudBackup?.verified && store.pendingOutboxCount() === 0 && (!config.requireSecondaryBackup || secondary?.backedUp)) {
          store.pruneHistory({ retentionDays: config.historyRetentionDays, minVersions: config.historyMinVersions });
          await sync.pruneCloudHistory({ retentionDays: config.historyRetentionDays, minVersions: config.historyMinVersions });
        }
      })().catch((error) => console.error('[backup]', error.message));
    }, config.fullBackupIntervalMs);
    // Catch-up for a publication that failed. It goes through the same pacing
    // as the commits, so the public row is written at most once per interval.
    if (!publicLiveTimer) publicLiveTimer = setInterval(() => {
      if (store.isActive()) sync.scheduleLivePublish();
    }, config.publicLiveIntervalMs);
    if (!secondaryBackupTimer && config.secondaryBackupDir) secondaryBackupTimer = setInterval(() => {
      void ensureSecondaryBackup().catch((error) => console.error('[secondary-backup]', error.message));
    }, config.secondaryBackupIntervalMs);
    if (!maintenanceTimer) maintenanceTimer = setInterval(cleanupEphemeralState, 60_000);
    if (!idleTimer) idleTimer = setInterval(() => void runIdleMaintenance(), config.idleCheckIntervalMs);
    if (firstStart) {
      const transition = store.getTransitionState();
      const ambiguous = ['activating', 'deactivating', 'deactivation-error', 'activation-error', 'restore-pending'].includes(transition);
      if (ambiguous && sync.isConfigured()) {
        void sync.reconcileTransition().then((result) => {
          if (result?.action === 'resume-local') {
            void sync.scheduleOutboxSync({ immediate: true });
            void sync.publishLiveSnapshot().catch((error) => console.error('[public-live:startup]', error.message));
            void ensureSecondaryBackup().catch((error) => console.error('[secondary-backup:startup]', error.message));
          }
        }).catch((error) => console.error('[reconcile:startup]', error.message));
      } else if (store.isActive()) {
        void runBackgroundHeartbeat('[heartbeat:startup]');
        void sync.scheduleOutboxSync({ immediate: true });
        void sync.publishLiveSnapshot().catch((error) => console.error('[public-live:startup]', error.message));
        void ensureSecondaryBackup().catch((error) => console.error('[secondary-backup:startup]', error.message));
      }
    }
  };

  const serveAppFile = (pathname, response) => {
    const relative = pathname === '/app/' ? 'index.html' : pathname.slice('/app/'.length);
    const candidate = path.resolve(config.webDist, relative || 'index.html');
    const root = path.resolve(config.webDist) + path.sep;
    const safeCandidate = candidate.startsWith(root) ? candidate : path.join(config.webDist, 'index.html');
    const finalPath = fs.existsSync(safeCandidate) && fs.statSync(safeCandidate).isFile() ? safeCandidate : path.join(config.webDist, 'index.html');
    if (!fs.existsSync(finalPath)) {
      sendJson(response, 404, { error: 'Build web non trovata. Esegui npm run build in FLBP ONLINE.' });
      return;
    }
    response.writeHead(200, { 'content-type': MIME[path.extname(finalPath).toLowerCase()] || 'application/octet-stream', 'cache-control': finalPath.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable' });
    // Senza listener 'error' un errore di lettura (EIO, EBUSY, file rimosso) è
    // un'eccezione non gestita e runtimeLogger chiude il processo.
    fs.createReadStream(finalPath).on('error', () => response.destroy()).pipe(response);
  };

  const serveDistAsset = (pathname, response) => {
    const candidate = path.resolve(config.webDist, pathname.replace(/^\/+/, ''));
    const root = path.resolve(config.webDist) + path.sep;
    if (!candidate.startsWith(root) || !fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) return false;
    response.writeHead(200, { 'content-type': MIME[path.extname(candidate).toLowerCase()] || 'application/octet-stream', 'cache-control': candidate.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable' });
    fs.createReadStream(candidate).on('error', () => response.destroy()).pipe(response);
    return true;
  };

  const server = http.createServer(async (request, response) => {
    response.flbpAcceptEncoding = request.headers['accept-encoding'] || '';
    let cors = {};
    try {
      const url = parseRequestUrl(request);
      cors = originHeaders(request);
      if (cors == null) return sendJson(response, 403, { error: 'Origine non autorizzata' });
      if (request.method === 'OPTIONS') {
        response.writeHead(204, { ...cors, 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'content-type,authorization,x-flbp-local-token,x-flbp-operation-id,x-flbp-writer-id' });
        return response.end();
      }
      if (request.method === 'POST') requireJsonRequest(request);
      if (request.method === 'POST' && url.pathname === '/control/local-session') {
        consumeRateLimit(request, 'local-session', 10, request.headers.origin || request.headers.host || 'loopback');
        if (!isTrustedLoopbackRequest(request)) {
          return sendJson(response, 403, { error: 'Sessione locale disponibile solo dal PC server.' }, cors);
        }
        return sendJson(response, 200, { ok: true, ...issueLocalAdminSession() }, { ...cors, 'cache-control': 'no-store' });
      }
      if (request.method === 'GET' && url.pathname === '/') {
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'content-security-policy': "default-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
        });
        return response.end(controlPage);
      }
      if (request.method === 'GET' && url.pathname === '/control.js') {
        response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
        return response.end(controlPageScript);
      }
      if (request.method === 'GET' && url.pathname.startsWith('/app/')) return serveAppFile(url.pathname, response);
      if (request.method === 'GET' && !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/control/') && serveDistAsset(url.pathname, response)) return;
      if (request.method === 'GET' && (url.pathname === '/health' || url.pathname === '/api/v1/discovery')) {
        const { databaseFile: _databaseFile, ...publicStatus } = store.status();
        const autoCloseAt = store.isActive() && sync.isConfigured() && config.autoDeactivateIdleMs > 0
          ? new Date(lastActivityAt + config.autoDeactivateIdleMs).toISOString()
          : null;
        return sendJson(response, 200, {
          ok: true,
          nodeId: sync.nodeId,
          publicUrl: config.publicUrl || null,
          ...publicStatus,
          secondaryBackup: {
            configured: !!config.secondaryBackupDir,
            required: !!config.requireSecondaryBackup,
            warning: secondaryWarning,
          },
          autoClose: { idleMs: config.autoDeactivateIdleMs, closesAt: autoCloseAt },
          configErrors,
        }, cors);
      }
      if (request.method === 'GET' && url.pathname === `/api/v1/public/workspace/${encodeURIComponent(config.workspaceId)}`) {
        requireActive();
        const metadata = store.getCurrentMetadata();
        if (!metadata) return sendJson(response, 404, { error: 'Snapshot non inizializzato' }, cors);
        const etag = `"${metadata.checksum}-${metadata.version}"`;
        if (request.headers['if-none-match'] === etag) {
          response.writeHead(304, { ...cors, etag, 'cache-control': 'no-cache' });
          return response.end();
        }
        const current = store.getPublicCurrent();
        return sendJson(response, 200, { workspace_id: config.workspaceId, state: current.publicState, updated_at: current.updatedAt, version: current.version, primary_epoch: current.primaryEpoch }, { ...cors, etag, 'cache-control': 'no-cache' });
      }
      if (request.method === 'GET' && url.pathname === `/api/v1/admin/workspace/${encodeURIComponent(config.workspaceId)}`) {
        requireActive();
        if (!requireAdmin(request)) return sendJson(response, 401, { error: 'Token Admin locale non valido' }, cors);
        const current = store.getCurrent();
        if (!current) return sendJson(response, 404, { error: 'Snapshot non inizializzato' }, cors);
        const etag = `"${current.checksum}-${current.version}-admin"`;
        if (request.headers['if-none-match'] === etag) {
          response.writeHead(304, { ...cors, etag, 'cache-control': 'no-cache' });
          return response.end();
        }
        return sendJson(response, 200, { workspace_id: config.workspaceId, state: current.state, updated_at: current.updatedAt, version: current.version, primary_epoch: current.primaryEpoch }, { ...cors, etag, 'cache-control': 'no-cache' });
      }
      if (request.method === 'POST' && url.pathname.startsWith('/api/v1/admin/write-lease/')) {
        consumeRateLimit(request, 'admin-write-lease', 240);
        if (!requireAdmin(request)) return sendJson(response, 401, { error: 'Token Admin locale non valido' }, cors);
        const body = await readBody(request);
        if (url.pathname.endsWith('/acquire')) {
          const out = store.acquireAdminWriterLease({
            holderId: body.holderId,
            holderLabel: body.holderLabel,
            takeover: body.takeover === true,
            ttlMs: 90_000,
          });
          return sendJson(response, 200, out, cors);
        }
        if (url.pathname.endsWith('/heartbeat')) {
          const out = store.acquireAdminWriterLease({ holderId: body.holderId, holderLabel: '', takeover: false, ttlMs: 90_000 });
          return sendJson(response, 200, out, cors);
        }
        if (url.pathname.endsWith('/release')) {
          return sendJson(response, 200, store.releaseAdminWriterLease(body.holderId), cors);
        }
      }
      if (request.method === 'POST' && url.pathname === `/api/v1/admin/workspace/${encodeURIComponent(config.workspaceId)}/commit`) {
        consumeRateLimit(request, 'authenticated-write', 240);
        requireWritable();
        if (!requireAdmin(request)) return sendJson(response, 401, { error: 'Token Admin locale non valido' }, cors);
        requireAdminWriter(request);
        ensureSecondaryTargetAvailable();
        const body = await readBody(request);
        const committed = await runDurableWrite(async () => {
          const result = store.commitSnapshot({ state: body.state, publicState: body.publicState, operationId: operationId(body), baseVersion: body.baseVersion, force: false, source: 'admin' });
          void sync.scheduleOutboxSync();
          sync.scheduleLivePublish();
          if (result.changesPublicArchive) scheduleArchiveBackup(result.version);
          await replicateAfterWrite(result.version);
          return result;
        });
        return sendJson(response, 200, { ok: true, updated_at: committed.updatedAt, version: committed.version, operation_id: committed.operationId, idempotent: committed.idempotent, primary_epoch: committed.primaryEpoch }, cors);
      }
      if (request.method === 'POST' && url.pathname === `/api/v1/admin/workspace/${encodeURIComponent(config.workspaceId)}/recover-local`) {
        consumeRateLimit(request, 'authenticated-write', 30, 'recover-local');
        requireWritable();
        if (!requireAdmin(request)) return sendJson(response, 401, { error: 'Token Admin locale non valido' }, cors);
        requireAdminWriter(request);
        ensureSecondaryTargetAvailable();
        const body = await readBody(request);
        if (body.confirmLocalRecovery !== true) {
          return sendJson(response, 400, { error: 'Conferma esplicita del recupero locale mancante', code: 'FLBP_LOCAL_RECOVERY_CONFIRM_REQUIRED' }, cors);
        }
        const before = store.getCurrent();
        if (!before) return sendJson(response, 404, { error: 'Snapshot non inizializzato' }, cors);
        const committed = await runDurableWrite(async () => {
          // The pre-recovery snapshot must be independently readable before
          // creating the replacement version. Snapshot history remains in
          // SQLite as an additional rollback point.
          await replicateAfterWrite(before.version);
          const protectedRecovery = preserveAuthoritativeRefereeReports({
            currentState: before.state,
            incomingState: body.state,
          });
          const result = store.commitSnapshot({
            state: protectedRecovery.state,
            publicState: body.publicState,
            operationId: operationId(body),
            baseVersion: body.baseVersion,
            force: false,
            source: 'admin-local-recovery',
          });
          void sync.scheduleOutboxSync();
          sync.scheduleLivePublish();
          if (result.changesPublicArchive) scheduleArchiveBackup(result.version);
          await replicateAfterWrite(result.version);
          return { result, preservedMatchIds: protectedRecovery.preservedMatchIds };
        });
        return sendJson(response, 200, {
          ok: true,
          state: committed.result.state,
          updated_at: committed.result.updatedAt,
          version: committed.result.version,
          operation_id: committed.result.operationId,
          idempotent: committed.result.idempotent,
          primary_epoch: committed.result.primaryEpoch,
          previous_version: before.version,
          preserved_referee_match_ids: committed.preservedMatchIds,
        }, cors);
      }
      if (request.method === 'POST' && url.pathname === `/api/v1/referee/workspace/${encodeURIComponent(config.workspaceId)}/auth`) {
        requireActive();
        consumeRateLimit(request, 'referee-auth', 20);
        const body = await readBody(request);
        const current = store.getCurrent();
        const expected = resolveRefereeSecret(current?.state, process.env.FLBP_REFEREE_PASSWORD || '');
        const tournamentOk = String(current?.state?.tournament?.id || '') === String(body.tournamentId || '');
        return sendJson(response, 200, { ok: tournamentOk && safeEqual(body.refereePassword, expected), auth_version: current?.state?.tournament?.refereesAuthVersion || null, updated_at: current?.updatedAt || null }, cors);
      }
      if (request.method === 'POST' && url.pathname === `/api/v1/referee/workspace/${encodeURIComponent(config.workspaceId)}/match-result`) {
        requireWritable();
        // Si contano solo i tentativi falliti; a limite esaurito anche la password giusta
        // riceve 429, altrimenti il limite non impedirebbe di indovinarla.
        assertRateLimitOpen(request, 'referee-auth', 20);
        const body = await readBody(request);
        const current = store.getCurrent();
        const expected = resolveRefereeSecret(current?.state, process.env.FLBP_REFEREE_PASSWORD || '');
        // Torneo e password si valutano insieme: torneo sbagliato con password giusta
        // risponde 401 come una password sbagliata, senza fare da oracolo.
        const tournamentOk = String(current?.state?.tournament?.id || '') === String(body.tournamentId || '');
        const passwordOk = safeEqual(body.refereePassword, expected);
        if (!tournamentOk || !passwordOk) {
          consumeRateLimit(request, 'referee-auth', 20);
          return sendJson(response, 401, { error: 'Password arbitri non valida' }, cors);
        }
        consumeRateLimit(request, 'referee-write', 240);
        ensureSecondaryTargetAvailable();
        const committed = await runDurableWrite(async () => {
          const result = store.commitMatchPatch({ tournamentId: body.tournamentId, matchId: body.matchId, matches: body.matches, operationId: operationId(body), source: 'referee' });
          void sync.scheduleOutboxSync();
          sync.scheduleLivePublish();
          await replicateAfterWrite(result.version);
          return result;
        });
        return sendJson(response, 200, { ok: true, updated_at: committed.updatedAt, version: committed.version, matches_count: Array.isArray(body.matches) ? body.matches.length : 0, auth_version: committed.state?.tournament?.refereesAuthVersion || null, idempotent: committed.idempotent, primary_epoch: committed.primaryEpoch }, cors);
      }
      if (request.method === 'POST' && url.pathname === `/api/v1/referee/workspace/${encodeURIComponent(config.workspaceId)}/admin-match-result`) {
        consumeRateLimit(request, 'authenticated-write', 240);
        requireWritable();
        if (!requireAdmin(request)) return sendJson(response, 401, { error: 'Token Admin locale non valido' }, cors);
        requireAdminWriter(request);
        ensureSecondaryTargetAvailable();
        const body = await readBody(request);
        const committed = await runDurableWrite(async () => {
          const result = store.commitMatchPatch({ tournamentId: body.tournamentId, matchId: body.matchId, matches: body.matches, operationId: operationId(body), source: 'admin' });
          void sync.scheduleOutboxSync();
          sync.scheduleLivePublish();
          await replicateAfterWrite(result.version);
          return result;
        });
        return sendJson(response, 200, { ok: true, updated_at: committed.updatedAt, version: committed.version, matches_count: Array.isArray(body.matches) ? body.matches.length : 0, idempotent: committed.idempotent, primary_epoch: committed.primaryEpoch }, cors);
      }
      if (request.method === 'POST' && url.pathname.startsWith('/control/')) {
        consumeRateLimit(request, 'control', 30);
        if (!requireAdmin(request)) return sendJson(response, 401, { error: 'Token Admin locale non valido' }, cors);
        if (configErrors.length) return sendJson(response, 400, { error: configErrors.join('\n') }, cors);
        if (url.pathname === '/control/resume-restored') {
          if (!store.isActive() || store.getTransitionState() !== 'restore-pending') {
            throw Object.assign(new Error('Nessun backup attivo in attesa di conferma.'), { statusCode: 409, code: 'FLBP_RESTORE_NOT_PENDING' });
          }
          if (!sync.isConfigured()) {
            throw Object.assign(new Error('Supabase deve essere raggiungibile per riconfermare il nodo ripristinato.'), { statusCode: 503, code: 'FLBP_RESTORE_NEEDS_CLOUD' });
          }
          const reconciliation = await sync.reconcileTransition();
          if (reconciliation?.action !== 'resume-local') throw new Error('Supabase non ha riconfermato la leadership del backup.');
          void sync.scheduleOutboxSync();
          return sendJson(response, 200, { ok: true, resumed: true, reconciliation, ...store.status() }, cors);
        }
        if (url.pathname === '/control/reconcile') {
          const transition = store.getTransitionState();
          if (transition === 'idle') return sendJson(response, 200, { ok: true, alreadyResolved: true, ...store.status() }, cors);
          const reconciliation = await sync.reconcileTransition();
          if (reconciliation?.action === 'resume-local') {
            void sync.scheduleOutboxSync({ immediate: true });
            void sync.publishLiveSnapshot().catch((error) => console.error('[public-live:reconcile]', error.message));
          }
          return sendJson(response, 200, { ok: true, reconciliation, ...store.status() }, cors);
        }
        if (url.pathname === '/control/activate') {
          const currentTransition = store.getTransitionState();
          if (store.isActive()) {
            if (currentTransition === 'idle') return sendJson(response, 200, { ok: true, alreadyActive: true, ...store.status() }, cors);
            throw Object.assign(new Error(`Impossibile attivare durante la transizione ${currentTransition}.`), { statusCode: 409, code: 'FLBP_LOCAL_TRANSITION' });
          }
          // Un secondo clic mentre l'attivazione è in corso non deve avviarne una seconda:
          // due attivazioni cloud concorrenti lasciano 'activation-error' su un nodo attivo.
          if (activationInFlight) {
            throw Object.assign(new Error('Attivazione già in corso: attendi l\'esito prima di riprovare.'), { statusCode: 409, code: 'FLBP_LOCAL_TRANSITION' });
          }
          ensureSecondaryTargetAvailable();
          store.setTransitionState('activating');
          activationInFlight = true;
          try {
            let activated;
            if (sync.isConfigured()) {
              const cloud = await sync.pullCloudSnapshot();
              if (!cloud) throw new Error('Supabase non contiene uno snapshot iniziale: attivazione locale rifiutata.');
              store.validateCloudSnapshotImport(cloud);
              activated = await sync.activate(cloud);
              store.importCloudSnapshot(cloud);
              await replicateAfterWrite(store.getCurrent()?.version);
              store.setActive(true, activated.epoch);
              store.setMeta('pending_primary_epoch', '');
            } else {
              if (!store.getCurrent()) throw new Error('DB locale vuoto: importa prima uno snapshot iniziale.');
              await replicateAfterWrite(store.getCurrent()?.version);
              store.setActive(true, 1);
              activated = { ok: true, epoch: 1, offlineOnly: true };
            }
            store.setTransitionState('idle');
            lastActivityAt = Date.now();
            startTimers();
            void runBackgroundHeartbeat('[heartbeat:activation]');
            void sync.scheduleOutboxSync({ immediate: true });
            void sync.publishLiveSnapshot().catch((error) => console.error('[public-live:activation]', error.message));
            return sendJson(response, 200, { ok: true, activated, ...store.status() }, cors);
          } catch (error) {
            store.setTransitionState('activation-error');
            throw error;
          } finally {
            activationInFlight = false;
          }
        }
        if (url.pathname === '/control/backup') {
          const result = await sync.backupSnapshot();
          const secondary = await replicateAfterWrite(store.getCurrent()?.version);
          const canPrune = !!result?.backedUp && !!result?.verified && store.pendingOutboxCount() === 0 && (!config.requireSecondaryBackup || !!secondary?.backedUp);
          const retention = canPrune
            ? store.pruneHistory({ retentionDays: config.historyRetentionDays, minVersions: config.historyMinVersions })
            : { skipped: true, reason: 'backup-completo-non-verificato' };
          const cloudRetention = canPrune
            ? await sync.pruneCloudHistory({ retentionDays: config.historyRetentionDays, minVersions: config.historyMinVersions })
            : { skipped: true, reason: 'backup-completo-non-verificato' };
          return sendJson(response, 200, { ok: true, result, secondary, retention, cloudRetention, ...store.status() }, cors);
        }
        if (url.pathname === '/control/sync-normalized') {
          const result = await sync.syncLiveNormalizedSnapshot();
          return sendJson(response, 200, { ok: true, normalized: result, ...store.status() }, cors);
        }
        if (url.pathname === '/control/deactivate') {
          const out = await deactivateLocalMode();
          return sendJson(response, 200, { ok: true, ...out, ...store.status() }, cors);
        }
      }
      return sendJson(response, 404, { error: 'Endpoint non trovato' }, cors);
    } catch (error) {
      const status = error instanceof VersionConflictError ? 409 : Number(error?.statusCode || 500);
      return sendJson(response, status, { error: error?.message || String(error), code: error?.code || null, currentVersion: error?.currentVersion ?? null }, {
        ...(cors || {}),
        ...(error?.retryAfter ? { 'retry-after': String(error.retryAfter) } : {}),
      });
    }
  });

  return {
    config,
    store,
    sync,
    server,
    listen: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, () => {
        // Timer e recupero all'avvio partono solo dopo aver ottenuto la porta: un secondo
        // processo su una porta occupata non deve toccare Supabase né il database
        // condiviso (heartbeat, backup, pubblicazione) prima di fallire.
        try {
          startTimers();
        } catch (error) {
          reject(error);
          return;
        }
        resolve(server.address());
      });
    }),
    close: () => new Promise((resolve) => {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (backupTimer) clearInterval(backupTimer);
      if (publicLiveTimer) clearInterval(publicLiveTimer);
      if (secondaryBackupTimer) clearInterval(secondaryBackupTimer);
      if (maintenanceTimer) clearInterval(maintenanceTimer);
      if (idleTimer) clearInterval(idleTimer);
      serverClosed = true;
      if (archiveBackupTimer) clearTimeout(archiveBackupTimer);
      archiveBackupTimer = null;
      sync.cancelScheduledOutboxSync();
      sync.cancelScheduledLivePublish();
      server.close(() => {
        void Promise.allSettled([durableWriteChain, archiveBackupRun]).then(() => {
          store.close();
          resolve();
        });
      });
    }),
  };
};

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  installRuntimeLogging({
    logFile: process.env.FLBP_RUNTIME_LOG_FILE || path.join(serverRoot, 'logs', 'server.log'),
  });
  const app = createLocalServer();
  app.listen().then(() => {
    console.log(`FLBP Server Locale: http://localhost:${app.config.port}`);
    console.log(`DB: ${app.store.filename}`);
    if (validateOperationalConfig(app.config).length) console.log('Configurazione incompleta: apri il pannello per i dettagli.');
  }).catch((error) => {
    console.error(error);
    // Timers start only after listen() succeeds, so nothing keeps this process
    // alive here: exit explicitly with a failure code so Task Scheduler can
    // restart it once the port is free.
    process.exit(1);
  });
}
