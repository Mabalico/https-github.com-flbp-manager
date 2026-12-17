import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { SignJWT, importPKCS8 } from 'https://esm.sh/jose@5.9.6';

type PushAction = 'ringing' | 'cancelled' | 'acknowledged';

type CallRow = {
  id: string;
  workspace_id: string;
  tournament_id: string;
  team_id: string;
  team_name: string | null;
  target_user_id: string;
  target_player_id: string | null;
  target_player_name: string | null;
  status: string;
};

type DeviceRow = {
  id: string;
  platform: 'web' | 'android' | 'ios';
  device_token: string | null;
  push_enabled: boolean | null;
};

type DispatchResult = {
  deviceId: string;
  platform: string;
  provider: string;
  ok: boolean;
  status?: number | null;
  code?: PushDispatchReasonCode | null;
  reason?: string | null;
  tokenInvalid?: boolean;
  tokenCleared?: boolean;
};

type PushDispatchReasonCode =
  | 'no_device'
  | 'web_only'
  | 'permission_denied'
  | 'token_missing'
  | 'provider_config_missing'
  | 'provider_rejected'
  | 'provider_error'
  | 'unsupported_platform';

type PushDispatchStatus = {
  code: PushDispatchReasonCode;
  reason: string;
};

type RuntimeEnv = {
  supabaseUrl: string;
  supabaseSecretKey: string;
  fcmProjectId: string | null;
  fcmClientEmail: string | null;
  fcmPrivateKey: string | null;
  apnsTeamId: string | null;
  apnsKeyId: string | null;
  apnsPrivateKey: string | null;
  apnsBundleId: string | null;
  apnsUseSandbox: boolean;
};

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });

const normalizeText = (value: unknown) => String(value ?? '').trim();

const normalizePrivateKey = (value: string | null | undefined) =>
  normalizeText(value).replace(/\\n/g, '\n');

// Secret API key (sb_secret_...) for server-side calls. FLBP_SUPABASE_SECRET_KEY,
// when set as a function secret, wins; otherwise use the keys Supabase provides
// as a JSON object keyed by name (SUPABASE_SECRET_KEYS): "default", or the only one.
const readSecretKey = () => {
  const explicit = normalizeText(Deno.env.get('FLBP_SUPABASE_SECRET_KEY'));
  if (explicit) return explicit;
  try {
    const keys = JSON.parse(normalizeText(Deno.env.get('SUPABASE_SECRET_KEYS')) || '{}');
    if (!keys || typeof keys !== 'object' || Array.isArray(keys)) return '';
    const byName = keys as Record<string, unknown>;
    const named = normalizeText(byName['default']);
    if (named) return named;
    const values = Object.values(byName).map((value) => normalizeText(value)).filter(Boolean);
    return values.length === 1 ? values[0] ?? '' : '';
  } catch {
    return '';
  }
};

const getEnv = (): RuntimeEnv => ({
  supabaseUrl: normalizeText(Deno.env.get('SUPABASE_URL')),
  supabaseSecretKey: readSecretKey(),
  fcmProjectId: normalizeText(Deno.env.get('FCM_PROJECT_ID')) || null,
  fcmClientEmail: normalizeText(Deno.env.get('FCM_CLIENT_EMAIL')) || null,
  fcmPrivateKey: normalizePrivateKey(Deno.env.get('FCM_PRIVATE_KEY')) || null,
  apnsTeamId: normalizeText(Deno.env.get('APNS_TEAM_ID')) || null,
  apnsKeyId: normalizeText(Deno.env.get('APNS_KEY_ID')) || null,
  apnsPrivateKey: normalizePrivateKey(Deno.env.get('APNS_PRIVATE_KEY')) || null,
  apnsBundleId: normalizeText(Deno.env.get('APNS_BUNDLE_ID')) || null,
  apnsUseSandbox: ['1', 'true', 'yes'].includes(normalizeText(Deno.env.get('APNS_USE_SANDBOX')).toLowerCase()),
});

const ensureBaseEnv = (env: RuntimeEnv) => {
  if (!env.supabaseUrl || !env.supabaseSecretKey) {
    throw new Error('Missing Supabase Edge Function environment. Configure SUPABASE_SECRET_KEYS or FLBP_SUPABASE_SECRET_KEY.');
  }
};

const readBearerToken = (req: Request) => {
  const authHeader = normalizeText(req.headers.get('Authorization'));
  return authHeader.replace(/^Bearer\s+/i, '').trim();
};

const createAdminClient = (env: RuntimeEnv) => createClient(env.supabaseUrl, env.supabaseSecretKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const buildNotificationContent = (action: PushAction, call: CallRow) => {
  const safeTeam = call.team_name || 'La tua squadra';
  switch (action) {
    case 'cancelled':
      return {
        title: 'FLBP • Chiamata annullata',
        body: `${safeTeam}: la chiamata per la partita è stata annullata.`,
      };
    case 'acknowledged':
      return {
        title: 'FLBP • Conferma registrata',
        body: `${safeTeam}: la conferma di ricezione è stata registrata.`,
      };
    default:
      return {
        title: 'FLBP • Chiamata squadra',
        body: `${safeTeam} è stata chiamata per la partita. Apri FLBP per confermare.`,
      };
  }
};

const buildDataPayload = (action: PushAction, call: CallRow) => ({
  callId: call.id,
  tournamentId: call.tournament_id,
  teamId: call.team_id,
  teamName: call.team_name || '',
  targetPlayerId: call.target_player_id || '',
  targetPlayerName: call.target_player_name || '',
  action,
  route: 'player_area',
});

const buildPushDataPayload = (action: PushAction, call: CallRow) => {
  if (action === 'cancelled' || action === 'acknowledged') {
    return buildDataPayload(action, call);
  }

  const content = buildNotificationContent(action, call);
  return {
    ...buildDataPayload(action, call),
    title: content.title,
    body: content.body,
  };
};

const ensureAdminUser = async (req: Request, env: RuntimeEnv, adminClient = createAdminClient(env)) => {
  const token = readBearerToken(req);
  if (!token) {
    throw new Response(JSON.stringify({ ok: false, reason: 'Missing Authorization bearer token.' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const {
    data: { user },
    error: userError,
  } = await adminClient.auth.getUser(token);
  if (userError || !user) {
    throw new Response(JSON.stringify({ ok: false, reason: 'Admin session invalid or expired.' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const { data: adminRow, error: adminError } = await adminClient
    .from('admin_users')
    .select('user_id')
    .eq('user_id', user.id)
    .maybeSingle();

  if (adminError || !adminRow) {
    throw new Response(JSON.stringify({ ok: false, reason: 'Admin access required.' }), {
      status: 403,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  return adminClient;
};

const ensureRefereeCallDispatch = async (
  adminClient: SupabaseClient,
  call: CallRow,
  body: Record<string, unknown>,
  action: PushAction,
) => {
  const refereePassword = normalizeText(body.refereePassword);
  const tournamentId = normalizeText(body.tournamentId);
  if (!refereePassword || !tournamentId) return false;

  if (action !== 'cancelled') {
    throw new Response(JSON.stringify({ ok: false, reason: 'Referee push dispatch can only cancel an active call.' }), {
      status: 403,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (call.tournament_id !== tournamentId) {
    throw new Response(JSON.stringify({ ok: false, reason: 'Call tournament mismatch.' }), {
      status: 403,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
  if (call.status !== 'cancelled') {
    throw new Response(JSON.stringify({ ok: false, reason: 'Call must be cancelled before referee silent push dispatch.' }), {
      status: 409,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // Same credential check as every referee RPC: a wrong password is audited and
  // counts towards the 30-failure lock, and while the lock is active every
  // attempt (right password included) is rejected as rate_limited.
  const { data, error } = await adminClient.rpc('flbp_referee_check_credentials', {
    p_workspace_id: call.workspace_id,
    p_tournament_id: tournamentId,
    p_password: refereePassword,
    p_action: 'player_call_push',
    p_auth_version: null,
  });
  if (error) throw new Error(error.message);

  const auth = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  if (auth.ok !== true) {
    const rateLimited = normalizeText(auth.reason) === 'rate_limited';
    throw new Response(JSON.stringify({
      ok: false,
      reason: rateLimited ? 'rate_limited' : 'Referee access required for this live tournament.',
    }), {
      status: rateLimited ? 429 : 403,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  return true;
};

const ensurePushDispatchAccess = async (
  req: Request,
  env: RuntimeEnv,
  adminClient: SupabaseClient,
  call: CallRow,
  body: Record<string, unknown>,
  action: PushAction,
) => {
  if (await ensureRefereeCallDispatch(adminClient, call, body, action)) return;
  await ensureAdminUser(req, env, adminClient);
};

const fetchCallRow = async (adminClient: SupabaseClient, workspaceId: string, callId: string) => {
  const { data, error } = await adminClient
    .from('player_app_calls')
    .select('id,workspace_id,tournament_id,team_id,team_name,target_user_id,target_player_id,target_player_name,status')
    .eq('workspace_id', workspaceId)
    .eq('id', callId)
    .maybeSingle<CallRow>();

  if (error) throw new Error(error.message);
  if (!data) throw new Response(JSON.stringify({ ok: false, reason: 'Call not found.' }), {
    status: 404,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
  return data;
};

const fetchTargetDevices = async (adminClient: SupabaseClient, call: CallRow) => {
  const { data, error } = await adminClient
    .from('player_app_devices')
    .select('id,platform,device_token,push_enabled')
    .eq('workspace_id', call.workspace_id)
    .eq('user_id', call.target_user_id);

  if (error) throw new Error(error.message);
  return (data || []) as DeviceRow[];
};

const getNoReadyDeviceStatus = (devices: DeviceRow[]): PushDispatchStatus => {
  if (!devices.length) {
    return {
      code: 'no_device',
      reason: 'Nessun dispositivo nativo registrato per questo giocatore. Apri l’app FLBP sul telefono con questo account e attiva le notifiche.',
    };
  }
  if (!devices.some((device) => device.platform === 'android' || device.platform === 'ios')) {
    return {
      code: 'web_only',
      reason: 'Per questo giocatore risultano solo sessioni web: serve aprire l’app Android/iOS e accedere con lo stesso account.',
    };
  }
  if (devices.some((device) => (device.platform === 'android' || device.platform === 'ios') && !device.push_enabled)) {
    return {
      code: 'permission_denied',
      reason: 'Il dispositivo del giocatore è registrato, ma le notifiche non risultano abilitate. Apri l’app FLBP e consenti le notifiche.',
    };
  }
  if (devices.some((device) => (device.platform === 'android' || device.platform === 'ios') && !normalizeText(device.device_token))) {
    return {
      code: 'token_missing',
      reason: 'Il dispositivo è registrato, ma non ha ancora un token push valido. Riapri l’app FLBP sul telefono e rientra nell’area giocatore.',
    };
  }
  return {
    code: 'unsupported_platform',
    reason: 'Nessun dispositivo Android/iOS pronto per ricevere notifiche push.',
  };
};

const getDeliveryErrorStatus = (error: unknown): PushDispatchStatus => {
  const reason = error instanceof Error ? error.message : String(error);
  if (/FCM|APNs|configured|Configurazione|Missing|APNS_|FCM_/i.test(reason)) {
    return { code: 'provider_config_missing', reason };
  }
  return { code: 'provider_error', reason };
};

const fetchGoogleAccessToken = async (env: RuntimeEnv) => {
  if (!env.fcmProjectId || !env.fcmClientEmail || !env.fcmPrivateKey) {
    throw new Error('Configurazione FCM mancante: imposta FCM_PROJECT_ID, FCM_CLIENT_EMAIL e FCM_PRIVATE_KEY sulla funzione player-call-push.');
  }

  const privateKey = await importPKCS8(env.fcmPrivateKey, 'RS256');
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
  })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(env.fcmClientEmail)
    .setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(privateKey);

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`FCM auth failed (${response.status}): ${JSON.stringify(payload)}`);
  }

  const accessToken = normalizeText((payload as Record<string, unknown>).access_token);
  if (!accessToken) {
    throw new Error('FCM auth response did not include an access_token.');
  }
  return accessToken;
};

const buildApnsJwt = async (env: RuntimeEnv) => {
  if (!env.apnsTeamId || !env.apnsKeyId || !env.apnsPrivateKey || !env.apnsBundleId) {
    throw new Error('Configurazione APNs mancante: imposta APNS_TEAM_ID, APNS_KEY_ID, APNS_PRIVATE_KEY e APNS_BUNDLE_ID sulla funzione player-call-push.');
  }

  const privateKey = await importPKCS8(env.apnsPrivateKey, 'ES256');
  const now = Math.floor(Date.now() / 1000);
  return await new SignJWT({ iss: env.apnsTeamId })
    .setProtectedHeader({ alg: 'ES256', kid: env.apnsKeyId })
    .setIssuedAt(now)
    .sign(privateKey);
};

const parseJsonSafe = (text: string): Record<string, unknown> | null => {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
};

// FCM v1 answers 404 with FcmError.errorCode = UNREGISTERED when the token is no longer valid.
// A bare 404 (for instance a wrong FCM_PROJECT_ID) is a configuration problem, not a dead token.
const isFcmTokenInvalid = (status: number, payload: string) => {
  if (status !== 404) return false;
  const error = parseJsonSafe(payload)?.error as Record<string, unknown> | undefined;
  const details = Array.isArray(error?.details) ? error.details as Array<Record<string, unknown>> : [];
  return details.some((detail) => normalizeText(detail?.errorCode).toUpperCase() === 'UNREGISTERED');
};

// APNs: 410 means the token is no longer active; 400 BadDeviceToken means the token is malformed
// or belongs to the other environment (sandbox/production).
const isApnsTokenInvalid = (status: number, payload: string) => {
  if (status === 410) return true;
  const reason = normalizeText(parseJsonSafe(payload)?.reason);
  return status === 400 && reason === 'BadDeviceToken';
};

const sendAndroidPush = async (env: RuntimeEnv, device: DeviceRow, action: PushAction, call: CallRow): Promise<DispatchResult> => {
  const accessToken = await fetchGoogleAccessToken(env);
  const data = buildPushDataPayload(action, call);
  // Only a "ringing" call carries a notification block: without it Android shows nothing while the
  // app is in background (the Capacitor plugin builds no notification from data-only messages).
  // "cancelled" and "acknowledged" stay data-only so they never raise a visible notification.
  const content = action === 'ringing' ? buildNotificationContent(action, call) : null;
  const response = await fetch(
    `https://fcm.googleapis.com/v1/projects/${env.fcmProjectId}/messages:send`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          token: normalizeText(device.device_token),
          data: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, String(value)])),
          ...(content ? { notification: { title: content.title, body: content.body } } : {}),
          android: {
            priority: 'high',
            ...(content ? { notification: { channel_id: 'team_calls', tag: `call-${call.id}` } } : {}),
          },
        },
      }),
    }
  );
  const payload = await response.text();
  return {
    deviceId: device.id,
    platform: 'android',
    provider: 'fcm',
    ok: response.ok,
    status: response.status,
    code: response.ok ? null : 'provider_rejected',
    reason: response.ok ? null : payload,
    tokenInvalid: !response.ok && isFcmTokenInvalid(response.status, payload),
  };
};

const sendIosPush = async (env: RuntimeEnv, device: DeviceRow, action: PushAction, call: CallRow): Promise<DispatchResult> => {
  const jwt = await buildApnsJwt(env);
  const content = buildNotificationContent(action, call);
  const isSilentClear = action === 'cancelled' || action === 'acknowledged';
  const endpoint = env.apnsUseSandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';
  const response = await fetch(`${endpoint}/3/device/${normalizeText(device.device_token)}`, {
    method: 'POST',
    headers: {
      authorization: `bearer ${jwt}`,
      'apns-topic': env.apnsBundleId!,
      'apns-push-type': isSilentClear ? 'background' : 'alert',
      'apns-priority': isSilentClear ? '5' : '10',
      'apns-collapse-id': `call-${call.id}`,
      'apns-expiration': isSilentClear ? '0' : String(Math.floor(Date.now() / 1000) + 3600),
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      aps: isSilentClear ? {
        'content-available': 1,
      } : {
        alert: content,
        sound: 'default',
        'thread-id': 'team_calls',
      },
      flbp: buildDataPayload(action, call),
    }),
  });
  const payload = await response.text();
  return {
    deviceId: device.id,
    platform: 'ios',
    provider: 'apns',
    ok: response.ok,
    status: response.status,
    code: response.ok ? null : 'provider_rejected',
    reason: response.ok ? null : payload,
    tokenInvalid: !response.ok && isApnsTokenInvalid(response.status, payload),
  };
};

// Drops a token the provider declared dead, so the next dispatch reports `token_missing`/`permission_denied`
// instead of failing again. The extra `device_token` filter keeps a token the device refreshed in the
// meantime. The app registers a fresh token the next time it is opened.
const clearInvalidDeviceToken = async (adminClient: SupabaseClient, call: CallRow, device: DeviceRow) => {
  const { error } = await adminClient
    .from('player_app_devices')
    .update({ push_enabled: false, device_token: null })
    .eq('workspace_id', call.workspace_id)
    .eq('id', device.id)
    .eq('device_token', normalizeText(device.device_token));
  return !error;
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return json(405, { ok: false, reason: 'Method not allowed.' });
  }

  const env = getEnv();
  try {
    ensureBaseEnv(env);
    const body = await req.json().catch(() => ({}));
    const bodyRecord = body as Record<string, unknown>;
    const workspaceId = normalizeText(bodyRecord.workspaceId);
    const callId = normalizeText(bodyRecord.callId);
    const action = normalizeText(bodyRecord.action).toLowerCase() as PushAction;

    if (!workspaceId || !callId || !['ringing', 'cancelled', 'acknowledged'].includes(action)) {
      return json(400, { ok: false, reason: 'Invalid push dispatch payload.' });
    }

    const adminClient = createAdminClient(env);
    const call = await fetchCallRow(adminClient, workspaceId, callId);
    await ensurePushDispatchAccess(req, env, adminClient, call, bodyRecord, action);
    const devices = await fetchTargetDevices(adminClient, call);
    const readyDevices = devices.filter((device: DeviceRow) =>
      normalizeText(device.device_token) &&
      device.push_enabled === true &&
      device.platform !== 'web'
    );

    if (!readyDevices.length) {
      const noReadyDeviceStatus = getNoReadyDeviceStatus(devices);
      return json(200, {
        ok: true,
        callId: call.id,
        action,
        skipped: true,
        code: noReadyDeviceStatus.code,
        reasonCode: noReadyDeviceStatus.code,
        reason: noReadyDeviceStatus.reason,
        deliveries: [],
      });
    }

    const deliveries: DispatchResult[] = [];
    for (const device of readyDevices) {
      try {
        let delivery: DispatchResult | null = null;
        if (device.platform === 'android') {
          delivery = await sendAndroidPush(env, device, action, call);
        } else if (device.platform === 'ios') {
          delivery = await sendIosPush(env, device, action, call);
        }
        if (delivery) {
          if (delivery.tokenInvalid) {
            delivery.tokenCleared = await clearInvalidDeviceToken(adminClient, call, device).catch(() => false);
          }
          deliveries.push(delivery);
        }
      } catch (error) {
        const deliveryErrorStatus = getDeliveryErrorStatus(error);
        deliveries.push({
          deviceId: device.id,
          platform: device.platform,
          provider: device.platform === 'ios' ? 'apns' : 'fcm',
          ok: false,
          code: deliveryErrorStatus.code,
          reason: deliveryErrorStatus.reason,
        });
      }
    }

    return json(200, {
      ok: true,
      callId: call.id,
      action,
      deliveries,
      skipped: deliveries.length === 0,
      code: deliveries.length === 0 ? 'unsupported_platform' : null,
      reasonCode: deliveries.length === 0 ? 'unsupported_platform' : null,
      reason: deliveries.length === 0 ? 'Nessun dispositivo nativo supportato trovato per il dispatch push.' : null,
    });
  } catch (error) {
    if (error instanceof Response) return error;
    return json(500, {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    });
  }
});
