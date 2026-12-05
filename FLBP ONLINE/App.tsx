import { createDatabaseRestoreSession, DATABASE_RESTORE_EVENT, type DatabaseRestoreRequest, type DatabaseRestoreStatus } from './services/databaseRestoreCoordinator';
import { createHallOfFameChronology } from './services/hallOfFameView';
import { publicEditionHistory } from './services/editionData';
import React, { useState, useEffect, useRef, useCallback, createContext, useContext } from 'react';
import { Home } from './components/Home';
import { PublicBrandStack } from './components/PublicBrandStack';
import { coerceAppState, type AppState } from './services/storageService';
import { getAppStateRepository } from './services/repository/getRepository';
import type { ReviewedDraftReconciliation } from './services/repository/AppStateRepository';
import { stableStateSerialize } from './services/stableStateSerialize';
import { hasUnsavedDraft, isDraftNavigationPending, requestDraftNavigation } from './services/draftNavigationGuard';
import { getSupabaseAccessToken, getSupabaseConfig, setRemoteBaseUpdatedAt } from './services/supabaseSession';
import { setDevRequestPerfContext } from './services/devRequestPerf';
import { acknowledgePlayerAppCall, clearPlayerSupabaseSession, ensureFreshPlayerSupabaseSession, getPlayerSupabaseSession, hasPlayerSupabaseAuthPayloadInUrl, pullPlayerAppCalls, pullWorkspaceState, signOutCurrentSupabaseSessions, SUPABASE_AUTH_STATE_CHANGE_EVENT } from './services/supabaseRest';
import { PLAYER_APP_CHANGE_EVENT, mapSupabaseCallRowToPlayerCallRequest, readPlayerPresenceSnapshot, readPlayerPreviewSession, type PlayerCallRequest, type PlayerPresenceSnapshot, signOutPlayerPreviewSession } from './services/playerAppService';
import { TV_PROJECTIONS, TvProjection, TournamentData } from './types';
import { DEFAULT_LANGUAGE, getTranslationValue, loadTranslationDictionary, translations, Language, LANGUAGES, type TranslationDictionary } from './services/i18nService';
import { isAdminWriteOnlyDbIssue, readDbSyncDiagnostics } from './services/dbDiagnostics';
import { isAutoStructuredSyncEnabled, isLocalOnlyMode } from './services/repository/featureFlags';
import { hasRemoteDraftCache } from './services/repository/remoteDraftCache';
import { readVitePublicDbRead } from './services/viteEnv';
import { resolveDataPlane } from './services/dataPlaneClient';
import {
    clearPublicDataCache, writeCachedPublicWorkspaceState
} from './services/publicDataCache';
import { mergePublicViewState } from './services/publicViewState';
import { getFantaHomeNotice } from './services/fantabeerpong/homeNotice';
import { buildTvProjectionUrl, readTvProjectionFromUrl } from './services/tvProjectionRoute';
import { BadgeCheck, BellRing, Menu, X, Settings, Home as HomeIcon, BarChart3, Trophy, Swords, Gavel, ChevronDown, TriangleAlert, UserRound, LogOut, Shield } from 'lucide-react';

// A stale chunk after a deploy is fixed by one reload; offline it would fail again
// and loop forever. Allow at most one automatic reload per window (per tab session).
const CHUNK_RELOAD_GUARD_KEY = 'flbp_chunk_reload_at_v1';
const CHUNK_RELOAD_MIN_INTERVAL_MS = 10 * 60 * 1000;

const reloadOnceForChunkError = (): boolean => {
    try {
        const last = Number(sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY) || 0);
        if (last > 0 && Date.now() - last < CHUNK_RELOAD_MIN_INTERVAL_MS) return false;
        sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now()));
    } catch {
        // Without a working guard an automatic reload could loop: never reload.
        return false;
    }
    window.location.reload();
    return true;
};

type UiErrorBoundaryProps = {
    title: string;
    onReset?: () => void;
    /** Clear the error after this delay so a transient render error cannot leave the screen stuck (TV). */
    autoResetMs?: number;
    children: React.ReactNode;
};

type UiErrorBoundaryState = { hasError: boolean; errorMsg: string };

class UiErrorBoundary extends React.Component<UiErrorBoundaryProps, UiErrorBoundaryState> {
    declare props: Readonly<UiErrorBoundaryProps>;
    declare setState: (
        state:
            | UiErrorBoundaryState
            | Partial<UiErrorBoundaryState>
            | ((
                  prevState: Readonly<UiErrorBoundaryState>,
                  props: Readonly<UiErrorBoundaryProps>
              ) => UiErrorBoundaryState | Partial<UiErrorBoundaryState> | null)
            | null,
        callback?: () => void
    ) => void;

    state: UiErrorBoundaryState = { hasError: false, errorMsg: '' };

    private autoResetTimer: number | null = null;

    static getDerivedStateFromError(err: any) {
        return { hasError: true, errorMsg: String(err?.message || err || 'Errore sconosciuto') };
    }

    componentDidCatch(err: any) {
        // eslint-disable-next-line no-console
        console.error('[UI ErrorBoundary]', err);

        const msg = String(err?.message || err || '');
        if (msg.includes('Failed to fetch dynamically imported module') || msg.includes('Importing a module script failed')) {
            if (reloadOnceForChunkError()) return;
        }

        const autoResetMs = this.props.autoResetMs;
        if (autoResetMs && autoResetMs > 0) {
            this.clearAutoResetTimer();
            this.autoResetTimer = window.setTimeout(() => {
                this.autoResetTimer = null;
                this.setState({ hasError: false, errorMsg: '' });
            }, autoResetMs);
        }
    }

    componentWillUnmount() {
        this.clearAutoResetTimer();
    }

    private clearAutoResetTimer() {
        if (this.autoResetTimer !== null) {
            window.clearTimeout(this.autoResetTimer);
            this.autoResetTimer = null;
        }
    }

    render() {
        if (!this.state.hasError) return this.props.children;

        return (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm max-w-2xl">
                <div className="flex items-start gap-3">
                    <div className="p-2 rounded-xl bg-amber-50 border border-amber-200">
                        <TriangleAlert className="w-5 h-5 text-amber-700" aria-hidden />
                    </div>
                    <div className="min-w-0">
                        <div className="font-black text-slate-900 text-lg">{this.props.title}</div>
                        <div className="text-sm text-slate-600 font-semibold mt-1">
                            Si è verificato un errore di rendering. Non dovresti vedere una schermata bianca.
                        </div>
                        <div className="mt-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl p-3 text-slate-700 overflow-auto">
                            {this.state.errorMsg}
                        </div>
                        <div className="mt-4 flex flex-wrap gap-2">
                            {this.props.onReset ? (
                                <button
                                    type="button"
                                    onClick={() => this.props.onReset?.()}
                                    className="px-4 py-2 rounded-xl font-black border border-slate-200 bg-white hover:bg-slate-50"
                                >
                                    Torna alla Home
                                </button>
                            ) : null}
                            <button
                                type="button"
                                onClick={() => window.location.reload()}
                                className="px-4 py-2 rounded-xl font-black border border-blue-700 bg-blue-700 text-white hover:bg-blue-800"
                            >
                                Ricarica pagina
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        );
    }
}

// Lazy-loaded: public secondary views stay out of the initial bundle.
const loadLeaderboardModule = () => import('./components/Leaderboard');
const loadHallOfFameModule = () => import('./components/HallOfFame');
const loadPublicTournamentsModule = () => import('./components/PublicTournaments');
const loadPublicTournamentDetailModule = () => import('./components/PublicTournamentDetail');
const loadRefereesAreaModule = () => import('./components/RefereesArea');
const loadPlayerAreaModule = () => import('./components/PlayerArea');
const loadHelpGuideModule = () => import('./components/HelpGuide');
const loadFantaBeerpongModule = () => import('./components/FantaBeerpong');

const loadSupabasePublicModule = () => import('./services/supabasePublic');
// Kept once loaded: a queued structured export can exist only after this
// module was loaded, so remote updates never load it just to clear the queue.
let loadedAutoDbSyncModule: typeof import('./services/autoDbSync') | null = null;
const loadAutoDbSyncModule = () => import('./services/autoDbSync').then((module) => {
    loadedAutoDbSyncModule = module;
    return module;
});


const getSupabasePublicOps = async () => {
    const module = await loadSupabasePublicModule();
    return {
        pullPublicWorkspaceState: module.pullPublicWorkspaceState,
        pullPublicWorkspaceLive: module.pullPublicWorkspaceLive,
        pullPublicWorkspaceUpdatedAt: module.pullPublicWorkspaceUpdatedAt,
        isPublicWorkspaceLiveUnavailableError: module.isPublicWorkspaceLiveUnavailableError,
        trackPublicSiteView: module.trackPublicSiteView
    };
};

const LeaderboardLazy = React.lazy(() =>
    loadLeaderboardModule().then((m) => ({ default: m.Leaderboard }))
);

const HallOfFameLazy = React.lazy(() =>
    loadHallOfFameModule().then((m) => ({ default: m.HallOfFame }))
);

const PublicTournamentsLazy = React.lazy(() =>
    loadPublicTournamentsModule().then((m) => ({ default: m.PublicTournaments }))
);

const PublicTournamentDetailLazy = React.lazy(() =>
    loadPublicTournamentDetailModule().then((m) => ({ default: m.PublicTournamentDetail }))
);

const RefereesAreaLazy = React.lazy(() =>
    loadRefereesAreaModule().then((m) => ({ default: m.RefereesArea }))
);

const PlayerAreaLazy = React.lazy(() =>
    loadPlayerAreaModule().then((m) => ({ default: m.PlayerArea }))
);

const HelpGuideLazy = React.lazy(() =>
    loadHelpGuideModule().then((m) => ({ default: m.HelpGuide }))
);

const FantaBeerpongLazy = React.lazy(() =>
    loadFantaBeerpongModule().then((m) => ({ default: m.FantaBeerpong }))
);

// Lazy-loaded: keeps initial bundle light (Admin pulls in heavy deps like xlsx)
const loadAdminDashboardModule = () => import('./components/AdminDashboard');
const AdminDashboardLazy = React.lazy(() =>
    loadAdminDashboardModule().then((m) => ({ default: m.AdminDashboard }))
);

// Lazy-loaded: TV mode is used occasionally and pulls in multiple TV components
const loadTvViewModule = () => import('./components/TvView');
const TvViewLazy = React.lazy(() =>
    loadTvViewModule().then((m) => ({ default: m.TvView }))
);

const RouteViewFallback: React.FC<{ immediate?: boolean }> = ({ immediate = false }) => {
    const [visible, setVisible] = useState(immediate);

    useEffect(() => {
        if (immediate) return;
        const timer = window.setTimeout(() => setVisible(true), 250);
        return () => window.clearTimeout(timer);
    }, [immediate]);

    if (!visible) {
        return <div className="p-6 min-h-[96px]" aria-hidden />;
    }

    return (
        <div className="p-6" aria-live="polite" aria-busy="true">
            <div className="max-w-3xl rounded-3xl border border-slate-200 bg-white/95 shadow-sm p-5 md:p-6">
                <div className="animate-pulse space-y-3">
                    <div className="h-4 w-28 rounded-full bg-slate-200" />
                    <div className="h-8 w-56 rounded-2xl bg-slate-200" />
                    <div className="h-4 w-full max-w-xl rounded-full bg-slate-100" />
                    <div className="grid gap-3 md:grid-cols-2">
                        <div className="h-24 rounded-2xl bg-slate-100" />
                        <div className="h-24 rounded-2xl bg-slate-100" />
                    </div>
                </div>
            </div>
        </div>
    );
};

export const LanguageContext = createContext<Language>(DEFAULT_LANGUAGE);
export const TranslationDictionariesContext = createContext<Partial<Record<Language, TranslationDictionary>>>(translations);

export const useTranslation = () => {
    const lang = useContext(LanguageContext);
    const dictionaries = useContext(TranslationDictionariesContext);
    const t = useCallback((key: string) => getTranslationValue(dictionaries, lang, key), [dictionaries, lang]);
    return {
        t,
        lang
    };
};

const GLOBAL_PLAYER_CALL_DISMISSED_KEY = 'flbp_global_player_call_dismissed_v1';

const readDismissedGlobalPlayerCallId = () => {
    try {
        return sessionStorage.getItem(GLOBAL_PLAYER_CALL_DISMISSED_KEY) || '';
    } catch {
        return '';
    }
};

const writeDismissedGlobalPlayerCallId = (callId: string) => {
    try {
        sessionStorage.setItem(GLOBAL_PLAYER_CALL_DISMISSED_KEY, callId);
    } catch {
        // ignore
    }
};

const GlobalPlayerCallNotice: React.FC<{
    playerPresence: PlayerPresenceSnapshot | null;
    onOpenPlayerArea: () => void;
    isAndroidWebViewRuntime?: boolean;
}> = ({ playerPresence, onOpenPlayerArea, isAndroidWebViewRuntime }) => {
    const { t } = useTranslation();
    const shouldUseAndroidBackdropFallback = isAndroidWebViewRuntime ?? isAndroidWebView;
    const [activeCall, setActiveCall] = useState<PlayerCallRequest | null>(null);
    const [dismissedCallId, setDismissedCallId] = useState(() => readDismissedGlobalPlayerCallId());
    const [ackBusy, setAckBusy] = useState(false);

    useEffect(() => {
        if (playerPresence?.mode !== 'live') {
            setActiveCall(null);
            return;
        }

        let cancelled = false;
        const refresh = async () => {
            try {
                const session = await ensureFreshPlayerSupabaseSession();
                if (!session?.accessToken) {
                    if (!cancelled) setActiveCall(null);
                    return;
                }
                const rows = await pullPlayerAppCalls({ normalizeStale: false });
                const nextCall = rows
                    .map(mapSupabaseCallRowToPlayerCallRequest)
                    .filter((call) => call.status === 'ringing' || call.status === 'acknowledged')
                    .sort((a, b) => b.requestedAt - a.requestedAt)[0] || null;
                if (!cancelled) setActiveCall(nextCall);
            } catch (error) {
                console.warn('FLBP global player call refresh failed', error);
                if (!cancelled) setActiveCall(null);
            }
        };

        const isVisible = () => {
            try {
                return document.visibilityState === 'visible';
            } catch {
                return true;
            }
        };
        const refreshNow = () => {
            if (!isVisible()) return;
            void refresh();
        };
        let intervalId: number | null = null;
        const stopPolling = () => {
            if (intervalId === null) return;
            window.clearInterval(intervalId);
            intervalId = null;
        };
        const startPolling = () => {
            if (intervalId !== null || !isVisible()) return;
            refreshNow();
            intervalId = window.setInterval(refreshNow, 12000);
        };
        const onVisible = () => {
            if (document.visibilityState === 'visible') startPolling();
            else stopPolling();
        };
        startPolling();
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', startPolling);
        window.addEventListener(PLAYER_APP_CHANGE_EVENT, refreshNow as EventListener);

        return () => {
            cancelled = true;
            stopPolling();
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('focus', startPolling);
            window.removeEventListener(PLAYER_APP_CHANGE_EVENT, refreshNow as EventListener);
        };
    }, [playerPresence?.accountId, playerPresence?.mode]);

    if (!activeCall || activeCall.id === dismissedCallId) return null;

    const dismiss = () => {
        writeDismissedGlobalPlayerCallId(activeCall.id);
        setDismissedCallId(activeCall.id);
    };

    const openPlayerArea = () => {
        dismiss();
        onOpenPlayerArea();
    };

    const acknowledge = async () => {
        if (!activeCall?.id || ackBusy) return;
        setAckBusy(true);
        try {
            await acknowledgePlayerAppCall(activeCall.id);
            setActiveCall({
                ...activeCall,
                status: 'acknowledged',
                acknowledgedAt: Date.now(),
            });
            window.dispatchEvent(new CustomEvent(PLAYER_APP_CHANGE_EVENT));
        } catch (error) {
            console.warn('FLBP global player call acknowledge failed', error);
        } finally {
            setAckBusy(false);
        }
    };

    const teamName = activeCall.teamName || 'la tua squadra';
    const alreadyAcknowledged = activeCall.status === 'acknowledged';
    const callBody = t('global_player_call_body').replace('{team}', teamName);

    return (
        <div className={`fixed inset-0 z-[80] flex items-center justify-center px-4 py-6 ${shouldUseAndroidBackdropFallback ? 'bg-slate-950/80' : 'flbp-backdrop-blur bg-slate-950/60 backdrop-blur-sm'}`} role="dialog" aria-modal="true" aria-labelledby="global-player-call-title">
            <div className="w-full max-w-lg overflow-hidden rounded-[30px] border border-amber-200/40 bg-white shadow-2xl shadow-slate-950/30">
                <div className="relative overflow-hidden bg-gradient-to-br from-slate-950 via-slate-900 to-amber-950 px-6 py-6 text-white">
                    <div className="absolute -right-10 -top-10 h-36 w-36 rounded-full bg-amber-400/20 blur-2xl" aria-hidden />
                    <div className="relative flex items-start gap-4">
                        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-amber-300/50 bg-amber-400/20 text-amber-200">
                            <BellRing className="h-7 w-7" />
                        </div>
                        <div className="min-w-0">
                            <div id="global-player-call-title" className="text-2xl font-black tracking-tight">{t('global_player_call_title')}</div>
                            <p className="mt-2 text-sm font-semibold leading-6 text-white/80">
                                {callBody}
                            </p>
                        </div>
                    </div>
                </div>
                <div className="space-y-4 px-6 py-5">
                    {alreadyAcknowledged ? (
                        <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-700">
                            <BadgeCheck className="h-4 w-4" />
                            {t('global_player_call_confirmed')}
                        </div>
                    ) : null}
                    <div className="grid gap-2 sm:grid-cols-2">
                        <button
                            type="button"
                            onClick={acknowledge}
                            disabled={ackBusy || alreadyAcknowledged}
                            className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-2xl bg-amber-400 px-4 py-2 text-sm font-black text-slate-950 shadow-sm transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                            <BadgeCheck className="h-4 w-4" />
                            {ackBusy ? t('global_player_call_confirming') : alreadyAcknowledged ? t('global_player_call_confirmed_button') : t('global_player_call_confirm')}
                        </button>
                        <button
                            type="button"
                            onClick={openPlayerArea}
                            className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2 text-sm font-black text-slate-800 shadow-sm transition hover:bg-slate-50"
                        >
                            {t('global_player_call_open_area')}
                        </button>
                    </div>
                    <button
                        type="button"
                        onClick={dismiss}
                        className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-black text-slate-600 transition hover:bg-slate-100"
                    >
                        {t('global_player_call_close')}
                    </button>
                </div>
            </div>
        </div>
    );
};

const assertTvProjectionSafe = (val: string | null | undefined): TvProjection => {
    if (!val) return 'scorers';
    return TV_PROJECTIONS.includes(val as TvProjection) ? (val as TvProjection) : 'scorers';
};

const coerceLoadedAppState = async (raw: unknown): Promise<AppState> => coerceAppState(raw);

const detectAndroidWebViewRuntime = () => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    if (params.get('native_shell') === 'android') return true;
    const ua = navigator.userAgent || '';
    const bridgeAvailable = typeof (window as any).FLBPNativePushBridge !== 'undefined';
    const classHint = typeof document !== 'undefined' && document.documentElement.classList.contains('flbp-android-webview');
    return /Android/i.test(ua) && (/\bwv\b/i.test(ua) || bridgeAvailable || classHint);
};

export const isAndroidWebView = detectAndroidWebViewRuntime();

const App: React.FC = () => {
    const repo = React.useMemo(() => getAppStateRepository(), []);
    const [androidWebViewRuntime, setAndroidWebViewRuntime] = useState(() => detectAndroidWebViewRuntime());
    const readPlayerPresenceState = useCallback((): PlayerPresenceSnapshot | null => {
        const cached = readPlayerPresenceSnapshot();
        const liveSession = getPlayerSupabaseSession();
        if (cached?.mode === 'live' && liveSession && cached.accountId === (liveSession.userId || liveSession.email)) return cached;
        if (liveSession?.userId || liveSession?.email) {
            const email = String(liveSession.email || '').trim();
            const fallbackName = email.split('@')[0]?.trim() || 'Profilo';
            return {
                accountId: String(liveSession.userId || email || 'player-live'),
                mode: 'live',
                email,
                firstName: fallbackName,
                displayName: fallbackName,
                lastActiveAt: Date.now(),
            };
        }

        const previewSession = readPlayerPreviewSession();
        if (cached?.mode === 'preview' && cached.accountId === previewSession?.accountId) return cached;
        if (previewSession?.accountId) {
            const email = String(previewSession.username || '').trim();
            const fallbackName = email.split('@')[0]?.trim() || 'Profilo';
            return {
                accountId: previewSession.accountId,
                mode: 'preview',
                email,
                firstName: fallbackName,
                displayName: fallbackName,
                lastActiveAt: previewSession.lastActiveAt || Date.now(),
            };
        }

        return null;
    }, []);

    const [state, setState] = useState<AppState>(() => repo.load());
    const saveTimeoutRef = useRef<number | null>(null);
    const latestStateRef = useRef<AppState>(state);
    const databaseRestorePausedRef = useRef(false);
    const persistenceGenerationRef = useRef(0);
    const databaseRestoreSessionRef = useRef<ReturnType<typeof createDatabaseRestoreSession> | null>(null);
    const [databaseRestoreStatus, setDatabaseRestoreStatus] = useState<DatabaseRestoreStatus>(null);
    const [adminSnapshotRevision, setAdminSnapshotRevision] = useState(0);
    const remoteAppliedRef = useRef(false);
    const remoteBootstrapRanRef = useRef(false);
    const remoteBootstrapActiveRef = useRef(false);
    const skipNextPersistRef = useRef(false);
    const lastRemoteUpdatedAtRef = useRef<string | null>(null);
    const [remoteBootstrapStatus, setRemoteBootstrapStatus] = useState<'idle' | 'booting' | 'ready'>('idle');
    const [publicDbState, setPublicDbState] = useState<AppState | null>(null);
    const VIEW_KEY = 'flbp_view';
    const POST_RELOAD_VIEW_KEY = 'flbp_post_reload_view';
    const LANG_KEY = 'flbp_lang';
    const SELECTED_TOURNAMENT_KEY = 'flbp_selected_tournament';
    const PUBLIC_DB_READ_LS_KEY = 'flbp_public_db_read';
    const SITE_VISIT_SESSION_KEY = 'flbp_site_visit_tracked_v1';
    const SITE_VISIT_DAY_KEY = 'flbp_site_visit_tracked_day_v1';
    const SITE_VISIT_PENDING_KEY = 'flbp_site_visit_pending_v1';

    const isNativeWindowsShell = () => {
        try { return Boolean((globalThis as any).__FLBP_NATIVE_WRITER_WINDOW_ID); } catch { return false; }
    };

    const safeView = (v: string | null | undefined) => {
        if (!v) return 'home';
        if (['home', 'leaderboard', 'hof', 'tournament', 'tournament_detail', 'player_area', 'admin', 'referees_area', 'fantabeerpong'].includes(v)) return v;
        return 'home';
    };

    const safeLanguage = (v: string | null | undefined) => {
        if (!v) return 'it' as Language;
        const found = LANGUAGES.find(l => l.code === v);
        return (found ? found.code : 'it') as Language;
    };

    const todayVisitKey = () => {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    };

    const nativeWindowsShell = isNativeWindowsShell();
    const routedTvMode = typeof window === 'undefined' ? null : readTvProjectionFromUrl(window.location.href);
    const isDedicatedTvProjection = routedTvMode !== null;

    const readRoute = () => {
        const params = new URLSearchParams(window.location.search);
        const view = safeView(params.get('view'));
        return { view, tournamentId: view === 'tournament_detail' ? params.get('flbp_tournament') || '' : '' };
    };

    const routeUrl = (nextView: string, tournamentId = '') => {
        const url = new URL(window.location.href);
        if (nextView === 'home') url.searchParams.delete('view');
        else url.searchParams.set('view', nextView);
        if (nextView === 'tournament_detail' && tournamentId) url.searchParams.set('flbp_tournament', tournamentId);
        else url.searchParams.delete('flbp_tournament');
        // A new history entry must never retain a session callback fragment.
        url.hash = '';
        return url.href;
    };

    const [view, setView] = useState(() => {
        if (hasPlayerSupabaseAuthPayloadInUrl()) return 'player_area';
        try {
            const postReloadView = sessionStorage.getItem(POST_RELOAD_VIEW_KEY);
            if (postReloadView) return safeView(postReloadView);
        } catch {
            // ignore
        }
        if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('view')) return readRoute().view;
        if (isNativeWindowsShell()) {
            try { return safeView(localStorage.getItem('flbp_active_view_v1')); } catch { /* ignore */ }
        }
        return 'home';
    });
    const [tvMode, setTvMode] = useState<TvProjection | null>(() => {
        if (routedTvMode) return routedTvMode;
        // The desktop shell uses an explicit URL for each projection window.
        // Never let a legacy shared localStorage value turn the Admin window into TV.
        if (nativeWindowsShell) return null;
        try {
            const stored = localStorage.getItem('flbp_tv_mode');
            return stored ? assertTvProjectionSafe(stored) : null;
        } catch {
            return null;
        }
    });
    const [language, setLanguage] = useState<Language>(() => {
        // localStorage can throw (blocked/disabled storage): fall back to the default language.
        try { return safeLanguage(localStorage.getItem(LANG_KEY)); } catch { return safeLanguage(null); }
    });
    const [translationDictionaries, setTranslationDictionaries] = useState<Partial<Record<Language, TranslationDictionary>>>(() => translations);
    const [selectedTournament, setSelectedTournament] = useState<{ data: TournamentData, isLive: boolean } | null>(null);
    const [routeTournamentId, setRouteTournamentId] = useState(() => typeof window !== 'undefined' && view === 'tournament_detail' ? readRoute().tournamentId : '');
    const [leaderboardReturnRequest, setLeaderboardReturnRequest] = useState(0);
    const historyIndexRef = useRef(typeof window === 'undefined' ? 0 : Number(window.history.state?.flbpViewIndex) || 0);
    const pendingPopIndexRef = useRef<number | null>(null);
    const [helpGuideReady, setHelpGuideReady] = useState(false);
    const [playerPresence, setPlayerPresence] = useState<PlayerPresenceSnapshot | null>(() => readPlayerPresenceState());

    const routeNavigationRequestRef = useRef(0);
    const fantaOriginViewRef = useRef('home');

    useEffect(() => {
        const handler = () => setPlayerPresence(readPlayerPresenceState());
        window.addEventListener('storage', handler);
        window.addEventListener('focus', handler);
        window.addEventListener(PLAYER_APP_CHANGE_EVENT, handler as EventListener);
        window.addEventListener(SUPABASE_AUTH_STATE_CHANGE_EVENT, handler as EventListener);
        const onVisible = () => {
            if (document.visibilityState === 'visible') handler();
        };
        document.addEventListener('visibilitychange', onVisible);
        handler();
        return () => {
            window.removeEventListener('storage', handler);
            window.removeEventListener('focus', handler);
            window.removeEventListener(PLAYER_APP_CHANGE_EVENT, handler as EventListener);
            window.removeEventListener(SUPABASE_AUTH_STATE_CHANGE_EVENT, handler as EventListener);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [readPlayerPresenceState]);

    const preloadViewChunk = useCallback((nextViewRaw: string) => {
        const nextView = safeView(nextViewRaw);
        switch (nextView) {
            case 'leaderboard':
                return loadLeaderboardModule();
            case 'hof':
                return loadHallOfFameModule();
            case 'tournament':
                return loadPublicTournamentsModule();
            case 'tournament_detail':
                return loadPublicTournamentDetailModule();
            case 'referees_area':
                return loadRefereesAreaModule();
            case 'player_area':
                return loadPlayerAreaModule();
            case 'fantabeerpong':
                return loadFantaBeerpongModule();
            case 'admin':
                return loadAdminDashboardModule();
            default:
                return Promise.resolve(null);
        }
    }, []);

    const navigateToView = useCallback(async (nextViewRaw: string, options?: { closeMenu?: boolean; tournament?: { data: TournamentData; isLive: boolean } }) => {
        const nextView = safeView(nextViewRaw);
        if (options?.closeMenu) {
            setMenuOpen(false);
        }
        const tournamentId = options?.tournament?.data.id || '';
        if (isDraftNavigationPending()) return;
        if (nextView === view && (!tournamentId || tournamentId === routeTournamentId)) {
            if (nextView === 'leaderboard') setLeaderboardReturnRequest(request => request + 1);
            return;
        }

        const requestId = ++routeNavigationRequestRef.current;
        try {
            await preloadViewChunk(nextView);
        } catch {
            // If preload fails, keep default route rendering fallback behavior.
        }
        if (routeNavigationRequestRef.current != requestId) return;
        await requestDraftNavigation(() => {
            if (routeNavigationRequestRef.current != requestId) return;
            if (nextView === 'fantabeerpong') fantaOriginViewRef.current = view;
            if (!isDedicatedTvProjection) {
                try {
                    const index = historyIndexRef.current + 1;
                    window.history.pushState({ flbpViewIndex: index }, '', routeUrl(nextView, tournamentId));
                    historyIndexRef.current = index;
                } catch {
                    // Views remain available if the browser blocks history writes.
                }
            }
            setRouteTournamentId(tournamentId);
            setSelectedTournament(options?.tournament || null);
            setView(nextView);
        });
    }, [isDedicatedTvProjection, preloadViewChunk, routeTournamentId, view]);

    useEffect(() => {
        if (view === 'tournament_detail') window.scrollTo({ top: 0, behavior: 'instant' });
    }, [view, routeTournamentId]);

    useEffect(() => {
        if (isDedicatedTvProjection) return;
        const onPopState = async (event: PopStateEvent) => {
            const index = Number(event.state?.flbpViewIndex) || 0;
            const pendingIndex = pendingPopIndexRef.current;
            if (pendingIndex !== null || isDraftNavigationPending()) {
                const restoreIndex = pendingIndex ?? historyIndexRef.current;
                if (restoreIndex !== index) window.history.go(restoreIndex - index);
                return;
            }
            const target = readRoute();
            if (index === historyIndexRef.current && target.view === view && target.tournamentId === routeTournamentId) return;
            ++routeNavigationRequestRef.current;
            pendingPopIndexRef.current = index;
            try {
                const accepted = await requestDraftNavigation(() => {
                    if (target.view === 'fantabeerpong') fantaOriginViewRef.current = view;
                    historyIndexRef.current = index;
                    setMenuOpen(false);
                    setRouteTournamentId(target.tournamentId);
                    setSelectedTournament(null);
                    setView(target.view);
                });
                if (!accepted && index !== historyIndexRef.current) {
                    window.history.go(historyIndexRef.current - index);
                }
            } finally {
                pendingPopIndexRef.current = null;
            }
        };
        window.addEventListener('popstate', onPopState);
        return () => window.removeEventListener('popstate', onPopState);
    }, [isDedicatedTvProjection, routeTournamentId, view]);

    const primeViewChunk = useCallback((nextViewRaw: string) => {
        void preloadViewChunk(nextViewRaw).catch(() => {
            // Warmup is best effort only.
        });
    }, [preloadViewChunk]);

    useEffect(() => {
        setDevRequestPerfContext({ view, tvMode });
    }, [view, tvMode]);

    useEffect(() => {
        // PlayerArea derives historical stats from the full workspace state;
        // the public mirror can lag behind aliases/manual integrations.
        if (view !== 'admin' && view !== 'player_area') return;
        if (repo.source !== 'remote') return;

        const refreshWorkspace = () => { void repo.refresh?.(); };
        if (view === 'admin') {
            // Admin remains the strong-sync entry point, but give auth/session
            // bootstrap a short head start to avoid colliding with the first
            // admin_users check on slower Supabase Nano cold starts.
            const timeoutId = window.setTimeout(() => {
                try {
                    if (document.visibilityState !== 'visible') return;
                } catch {
                    // ignore visibility probe failures
                }
                refreshWorkspace();
            }, 3000);
            return () => window.clearTimeout(timeoutId);
        }

        if (!getSupabaseAccessToken()) return;
        refreshWorkspace();
        window.addEventListener(PLAYER_APP_CHANGE_EVENT, refreshWorkspace as EventListener);
        return () => {
            window.removeEventListener(PLAYER_APP_CHANGE_EVENT, refreshWorkspace as EventListener);
        };
    }, [view, repo]);

    useEffect(() => {
        if (tvMode) {
            setHelpGuideReady(false);
            return;
        }

        let cancelled = false;
        let idleId: number | null = null;
        let timeoutId: ReturnType<typeof globalThis.setTimeout> | null = null;

        const activate = () => {
            if (cancelled) return;
            setHelpGuideReady(true);
            void loadHelpGuideModule().catch(() => {
                // Best effort only.
            });
        };

        if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
            const idleWindow = window as Window & {
                requestIdleCallback: (callback: IdleRequestCallback, options?: IdleRequestOptions) => number;
                cancelIdleCallback: (handle: number) => void;
            };
            idleId = idleWindow.requestIdleCallback(() => activate(), { timeout: 1500 });
        } else {
            timeoutId = globalThis.setTimeout(() => activate(), 900);
        }

        return () => {
            cancelled = true;
            if (idleId !== null && typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
                (window as Window & { cancelIdleCallback: (handle: number) => void }).cancelIdleCallback(idleId);
            }
            if (timeoutId !== null) {
                globalThis.clearTimeout(timeoutId);
            }
        };
    }, [tvMode]);

    useEffect(() => {
        if (tvMode) return;

        let cancelled = false;
        let idleId: number | null = null;
        let timeoutId: ReturnType<typeof globalThis.setTimeout> | null = null;
        let secondaryTimeoutId: ReturnType<typeof globalThis.setTimeout> | null = null;

        const preloadPrimaryRouteChunks = () => {
            if (cancelled) return;
            void loadPublicTournamentsModule();
            void loadLeaderboardModule();
        };

        const preloadSecondaryRouteChunks = () => {
            if (cancelled) return;
            void loadHallOfFameModule();
            void loadPublicTournamentDetailModule();
        };

        if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
            const idleWindow = window as Window & {
                requestIdleCallback: (callback: IdleRequestCallback, options?: IdleRequestOptions) => number;
                cancelIdleCallback: (handle: number) => void;
            };
            idleId = idleWindow.requestIdleCallback(() => {
                preloadPrimaryRouteChunks();
                secondaryTimeoutId = globalThis.setTimeout(preloadSecondaryRouteChunks, import.meta.env.DEV ? 1800 : 900);
            }, { timeout: import.meta.env.DEV ? 2000 : 1200 });
        } else {
            timeoutId = globalThis.setTimeout(() => {
                preloadPrimaryRouteChunks();
                secondaryTimeoutId = globalThis.setTimeout(preloadSecondaryRouteChunks, import.meta.env.DEV ? 1800 : 900);
            }, import.meta.env.DEV ? 900 : 180);
        }

        return () => {
            cancelled = true;
            if (idleId !== null && typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
                (window as Window & { cancelIdleCallback: (handle: number) => void }).cancelIdleCallback(idleId);
            }
            if (timeoutId !== null) {
                globalThis.clearTimeout(timeoutId);
            }
            if (secondaryTimeoutId !== null) {
                globalThis.clearTimeout(secondaryTimeoutId);
            }
        };
    }, [tvMode]);

    // Header UI helpers
    const langMenuRef = useRef<HTMLDetailsElement | null>(null);
    const currentLang = LANGUAGES.find(l => l.code === language) || LANGUAGES[0];
    const primeLanguageDictionary = useCallback((code: Language) => {
        if (translationDictionaries[code]) return;
        void loadTranslationDictionary(code)
            .then((dictionary) => {
                setTranslationDictionaries((prev) => (prev[code] ? prev : { ...prev, [code]: dictionary }));
            })
            .catch(() => {
                // Warmup is best effort only.
            });
    }, [translationDictionaries]);

    const setLanguageAndClose = (code: Language) => {
        primeLanguageDictionary(code);
        setLanguage(code);
        try {
            if (langMenuRef.current) langMenuRef.current.open = false;
        } catch {
            // ignore
        }
    };

    // Optional: read-only public/TV DB snapshot (sanitized) for multi-device displays.
    // Default OFF to avoid any behavior change.
    const publicDbReadEnabled = () => {
        if (isLocalOnlyMode()) return false;
        // If DB is the primary repository, public reads should be enabled by default
        // to keep multi-device public/TV views coherent.
        if (repo.source === 'remote') return true;
        try {
            const v = String(readVitePublicDbRead() ?? '').trim().toLowerCase();
            if (v === '1' || v === 'true' || v === 'yes') return true;
        } catch {
            // ignore
        }
        try {
            return (localStorage.getItem(PUBLIC_DB_READ_LS_KEY) || '').trim() === '1';
        } catch {
            return false;
        }
    };

    const stateForPublicViews = React.useMemo<AppState>(() => {
        return mergePublicViewState(state, publicDbState);
    }, [publicDbState, state]);

    const publicHistory = React.useMemo(() => publicEditionHistory(stateForPublicViews), [stateForPublicViews]);
    const publicWinners = React.useMemo(() => {
        const chronology = createHallOfFameChronology(stateForPublicViews.tournamentHistory);
        const entries = stateForPublicViews.hallOfFame.filter(entry => entry.type === 'winner').sort(chronology.compare);
        const winnersById = new Map<string, string>();
        for (const entry of entries) {
            for (const id of [entry.tournamentId, entry.sourceTournamentId]) {
                if (id && entry.teamName && !winnersById.has(id)) winnersById.set(id, entry.teamName);
            }
        }
        const winner = entries[0];
        return {
            winnersById,
            lastChampion: winner ? {
                date: chronology.getDate(winner) || String(winner.year || ''),
                teamName: winner.teamName,
                players: winner.playerNames || [],
                tournamentName: winner.tournamentName,
            } : undefined,
        };
    }, [stateForPublicViews.hallOfFame, stateForPublicViews.tournamentHistory]);
    const publicLiveTournament = stateForPublicViews.tournament;
    const [mainHeader, setMainHeader] = useState<HTMLElement | null>(null);
    const [mainHeaderHeight, setMainHeaderHeight] = useState(0);
    useEffect(() => {
        if (!mainHeader) return;
        const measure = () => setMainHeaderHeight(mainHeader.offsetHeight);
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(measure);
        observer.observe(mainHeader);
        return () => observer.disconnect();
    }, [mainHeader]);

    const hasAdminSnapshotSession = !!getSupabaseAccessToken();
    const stateForPlayerArea = React.useMemo<AppState>(() => (
        // Admin sessions can use the full workspace state. Normal player/public
        // sessions should use the public mirror instead of attempting admin-only
        // snapshot reads, which are slower and can be denied by RLS.
        repo.source === 'remote' && hasAdminSnapshotSession ? state : stateForPublicViews
    ), [hasAdminSnapshotSession, repo.source, state, stateForPublicViews]);

    // Lightweight, informative banner for ops (non-blocking).
    const dbPrimaryActive = repo.source === 'remote';
    const dbDiag = (() => {
        try { return readDbSyncDiagnostics(); } catch { return {}; }
    })();
    const dbLastErrorMessage = String((dbDiag as any)?.lastErrorMessage || '').trim();
    const hasVisibleDbError = !!((dbDiag as any)?.lastErrorAt) && !(repo.source === 'remote' && !getSupabaseAccessToken() && isAdminWriteOnlyDbIssue(dbLastErrorMessage));
    const hasDbConflict = !!(dbDiag as any)?.lastConflictAt;
    const structuredAutoSyncOn = (() => {
        try { return isAutoStructuredSyncEnabled(); } catch { return false; }
    })();

    // ----------------------------
    // Remote DB-first bootstrap
    // ----------------------------
    // When RemoteRepository is enabled and Supabase is configured,
    // we perform a short, best-effort DB pull BEFORE rendering the interactive UI.
    // This avoids an admin working on stale local state when the DB is newer.
    //
    // Safety:
    // - Only runs when repo.source is 'remote'
    // - Skips TV mode (to keep TV ultra-stable)
    // - Has a short timeout and silently falls back to local
    useEffect(() => {
        if (remoteBootstrapRanRef.current) return;
        if (tvMode) return;
        if (repo.source !== 'remote') return;

        const cfg = getSupabaseConfig();
        if (!cfg) return;
        if (!getSupabaseAccessToken()) {
            remoteBootstrapRanRef.current = true;
            remoteBootstrapActiveRef.current = false;
            setRemoteBootstrapStatus('ready');
            return;
        }

        if (hasRemoteDraftCache()) {
            remoteBootstrapRanRef.current = true;
            remoteBootstrapActiveRef.current = false;
            setRemoteBootstrapStatus('ready');
            return;
        }

        const hydrationGeneration = persistenceGenerationRef.current;
        remoteBootstrapRanRef.current = true;
        remoteBootstrapActiveRef.current = true;
        setRemoteBootstrapStatus('booting');

        let cancelled = false;
        let released = false;
        const timeoutMs = 1800;
        const releaseBootstrap = () => {
            if (released) return;
            released = true;
            remoteBootstrapActiveRef.current = false;
            if (!cancelled) setRemoteBootstrapStatus('ready');
        };
        const hardReleaseTimer = window.setTimeout(() => {
            releaseBootstrap();
        }, 2600);
        const withTimeout = async <T,>(p: Promise<T>, ms: number): Promise<T | null> => {
            return await Promise.race([
                p,
                new Promise<null>((resolve) => {
                    window.setTimeout(() => resolve(null), ms);
                })
            ]);
        };

        (async () => {
            try {
                const row = await withTimeout(pullWorkspaceState(), timeoutMs);
                if (cancelled) return;
                if (!row?.state) return;

                // Apply DB snapshot as our initial state.
                const next = await coerceLoadedAppState(row.state);
                if (databaseRestorePausedRef.current || hydrationGeneration !== persistenceGenerationRef.current) return;
                skipNextPersistRef.current = true;
                remoteAppliedRef.current = true;
                lastRemoteUpdatedAtRef.current = row.updated_at || null;
                setState(next);

                try {
                    if (row.updated_at) setRemoteBaseUpdatedAt(row.updated_at);
                } catch {
                    // ignore
                }
            } catch {
                // Silent fallback to local state
            }
        })().finally(() => {
            window.clearTimeout(hardReleaseTimer);
            releaseBootstrap();
        });

        return () => {
            cancelled = true;
            window.clearTimeout(hardReleaseTimer);
        };
    }, [repo, tvMode]);

    const persistDebouncedState = useCallback(() => {
        const toPersist = latestStateRef.current;
        const saveGeneration = persistenceGenerationRef.current;
        try { repo.save(toPersist); }
        catch { return; } // LocalRepository records the failure for the Admin banner.

        void Promise.resolve(repo.flush?.()).then(async confirmed => {
            const projection = repo.source === 'remote' ? confirmed : toPersist;
            if (!projection || hasRemoteDraftCache()) return;
            const { scheduleAutoStructuredSync } = await loadAutoDbSyncModule();
            if (databaseRestorePausedRef.current || saveGeneration !== persistenceGenerationRef.current) return;
            if (hasRemoteDraftCache()) return;
            scheduleAutoStructuredSync(projection);
        }).catch(() => {
            // The repository and projection each report their own sync failures.
        });
    }, [repo]);

    useEffect(() => {
        const update = () => repo.setAdminRealtimeActive?.(view === 'admin' && !tvMode);
        window.addEventListener(SUPABASE_AUTH_STATE_CHANGE_EVENT, update);
        window.addEventListener('storage', update);
        update();
        return () => {
            window.removeEventListener(SUPABASE_AUTH_STATE_CHANGE_EVENT, update);
            window.removeEventListener('storage', update);
            repo.setAdminRealtimeActive?.(false);
        };
    }, [repo, view, tvMode]);

    // If RemoteRepository is enabled and can pull a newer snapshot,
    // apply it to the live state too, not only to a cache for the next reload.
    // This keeps multiple devices aligned on the same online state.
    useEffect(() => {
        if (!repo.subscribe) return;
        const unsub = repo.subscribe((next, meta) => {
            if (databaseRestorePausedRef.current) return;
            const updatedAt = meta?.updatedAt || null;
            if (updatedAt && lastRemoteUpdatedAtRef.current === updatedAt) {
                return;
            }
            skipNextPersistRef.current = true;
            remoteAppliedRef.current = true;
            lastRemoteUpdatedAtRef.current = updatedAt;
            try {
                setRemoteBaseUpdatedAt(updatedAt);
            } catch {
                // ignore
            }
            // The base cursor now points at this state: a structured export
            // still queued from before must not be pushed on top of it.
            loadedAutoDbSyncModule?.replacePendingAutoStructuredSync(next);
            try {
                localStorage.removeItem('flbp_remote_update_available');
            } catch {
                // ignore
            }
            latestStateRef.current = next;
            setState(next);
        }, () => {
            if (databaseRestorePausedRef.current || saveTimeoutRef.current == null || view !== 'admin' || tvMode) return false;
            window.clearTimeout(saveTimeoutRef.current);
            saveTimeoutRef.current = null;
            persistDebouncedState();
            return true;
        });
        return () => {
            try { unsub && unsub(); } catch {}
        };
    }, [repo, persistDebouncedState, view, tvMode]);

    useEffect(() => {
        if (!publicDbReadEnabled()) {
            setPublicDbState(null);
            return;
        }

        // If Supabase isn't configured we silently fall back to local state.
        if (!getSupabaseConfig()) return;

        // Public views always refresh once on enter; continuous polling stays only where it adds value.
        // PlayerArea uses the remote repository refresh for full alias/history data, so avoid
        // doubling it with a public mirror pull on the same route transition.
        // FantaBeerpong reads its own normalized/public Fanta tables directly; pulling the whole
        // public workspace snapshot here only duplicates load and can briefly show stale live state.
        const playerAreaUsesRemoteRefresh = view === 'player_area' && repo.source === 'remote' && !!getSupabaseAccessToken();
        const fantaUsesDedicatedReads = view === 'fantabeerpong';
        const shouldLoad = tvMode != null || (view !== 'admin' && !playerAreaUsesRemoteRefresh && !fantaUsesDedicatedReads);
        if (!shouldLoad) return;

        let cancelled = false;
        const shouldPollNow = () => {
            try {
                return document.visibilityState === 'visible';
            } catch {
                return true;
            }
        };
        // Last live row applied by this effect run. The 1 Hz local poll gets the very
        // same row back (HTTP 304 / unchanged updated_at): rebuilding the state each time
        // made every useMemo (TV bracket included) recompute for hours.
        let lastLiveRow: unknown = null;
        let lastLiveSignature: string | null = null;
        // Set by every live read: the Home stops polling once a tournament is live.
        let liveTournamentSeen = false;
        const liveRowSignature = (row: any): string | null => {
            const updatedAt = typeof row?.updated_at === 'string' ? row.updated_at : '';
            if (!updatedAt) return null;
            return `${updatedAt}|${row?.version ?? ''}|${row?.primary_epoch ?? ''}`;
        };

        const hydratePublicRow = async (row: Awaited<ReturnType<Awaited<ReturnType<typeof getSupabasePublicOps>>['pullPublicWorkspaceState']>>) => {
            if (!row?.state) return false;
            try {
                const next = coerceAppState(row.state, { publicSnapshot: true });
                if (cancelled) return false;
                // A full snapshot replaces the live overlay: the next live row must be applied again.
                lastLiveRow = null;
                lastLiveSignature = null;
                setPublicDbState(next);
            } catch {
                // silent fallback to local state
                return false;
            }
            return true;
        };

        const rawHas = (raw: unknown, key: string) =>
            !!raw && typeof raw === 'object' && Object.prototype.hasOwnProperty.call(raw, key);

        const hydratePublicLiveRow = async (row: Awaited<ReturnType<Awaited<ReturnType<typeof getSupabasePublicOps>>['pullPublicWorkspaceLive']>>) => {
            if (!row?.state) return false;
            const signature = liveRowSignature(row);
            if (row === lastLiveRow || (signature !== null && signature === lastLiveSignature)) return true;
            try {
                const raw = row.state as any;
                const live = coerceAppState(raw, { publicSnapshot: true });
                if (cancelled) return false;
                lastLiveRow = row;
                lastLiveSignature = signature;
                setPublicDbState((current) => {
                    const next: AppState = { ...(current || live) };
                    if (rawHas(raw, '__schemaVersion')) next.__schemaVersion = live.__schemaVersion;
                    if (rawHas(raw, 'teams')) next.teams = live.teams;
                    if (rawHas(raw, 'fantaSettings')) next.fantaSettings = live.fantaSettings;
                    if (rawHas(raw, 'tournament')) next.tournament = live.tournament;
                    if (rawHas(raw, 'tournamentMatches')) next.tournamentMatches = live.tournamentMatches;
                    if (next.tournament) {
                        next.tournament = { ...next.tournament, matches: next.tournamentMatches || [] };
                    }
                    return coerceAppState(next, { publicSnapshot: true });
                });
            } catch {
                return false;
            }
            return true;
        };

        const pullFullSnapshot = async () => {
            if (!shouldPollNow()) return;
            try {
                const ops = await getSupabasePublicOps();
                const row = await ops.pullPublicWorkspaceState({ kind: 'polling', source: 'App.publicWorkspacePoll' });
                if (cancelled) return;
                if (!row?.state) return;
                writeCachedPublicWorkspaceState(row);
                await hydratePublicRow(row);
            } catch {
                // silent fallback to local state
            }
        };

        const pullLiveSnapshot = async () => {
            if (!shouldPollNow()) return;
            try {
                const ops = await getSupabasePublicOps();
                try {
                    const row = await ops.pullPublicWorkspaceLive({ kind: 'polling', source: 'App.publicWorkspaceLivePoll' });
                    if (cancelled) return;
                    if (!row?.state) return;
                    liveTournamentSeen = !!(row.state as any).tournament;
                    await hydratePublicLiveRow(row);
                    return;
                } catch (liveError) {
                    if (!ops.isPublicWorkspaceLiveUnavailableError(liveError)) {
                        throw liveError;
                    }
                }

                const row = await ops.pullPublicWorkspaceState({ kind: 'polling', source: 'App.publicWorkspacePoll.fallback' });
                if (cancelled) return;
                if (!row?.state) return;
                liveTournamentSeen = !!(row.state as any).tournament;
                writeCachedPublicWorkspaceState(row);
                await hydratePublicRow(row);
            } catch {
                // silent fallback to local state
            }
        };

        // The compact live row is the authoritative overlay for the current
        // tournament, including the meaningful "no live tournament" state
        // after an archive. Always apply it once after the full public
        // snapshot; otherwise non-polling routes (Albo d'Oro, and the Home once
        // it saw a live tournament) can keep showing the last tournament from
        // an older 30-minute backup.
        // A page opened in a background tab skips this first read (shouldPollNow):
        // it runs once, as soon as the page becomes visible. Without it the Home
        // only refreshed the live row and other routes read nothing at all.
        let initialLoadDone = false;
        const loadInitialSnapshot = () => {
            if (initialLoadDone || !shouldPollNow()) return;
            initialLoadDone = true;
            void (async () => {
                await pullFullSnapshot();
                if (!cancelled) await pullLiveSnapshot();
            })();
        };
        loadInitialSnapshot();

        // La Home lasciata aperta prima dell'avvio deve mostrare «LIVE ORA»:
        // controlla la riga live, piccola finché non parte un torneo, e smette
        // appena lo vede. I dettagli si aggiornano nella pagina del torneo.
        const isHomeView = tvMode == null && view === 'home';
        const homeSawLive = () => isHomeView && liveTournamentSeen;
        const shouldKeepPolling = tvMode != null
            || isHomeView
            || view === 'tournament'
            || (view === 'tournament_detail' && !!selectedTournament?.isLive);

        if (!shouldKeepPolling) {
            if (initialLoadDone) {
                return () => {
                    cancelled = true;
                };
            }
            document.addEventListener('visibilitychange', loadInitialSnapshot);
            window.addEventListener('focus', loadInitialSnapshot);
            return () => {
                cancelled = true;
                document.removeEventListener('visibilitychange', loadInitialSnapshot);
                window.removeEventListener('focus', loadInitialSnapshot);
            };
        }

        const onVisiblePollLive = () => {
            if (!shouldPollNow()) return;
            if (!initialLoadDone) {
                loadInitialSnapshot();
                return;
            }
            if (homeSawLive()) return;
            void pullLiveSnapshot();
        };
        document.addEventListener('visibilitychange', onVisiblePollLive);
        window.addEventListener('focus', onVisiblePollLive);

        const isTvMode = tvMode != null;
        const IDLE_THRESHOLD_MS = 5 * 60 * 1000;
        let lastActivityAt = Date.now();
        const isCurrentlyIdle = () => !isTvMode && Date.now() - lastActivityAt > IDLE_THRESHOLD_MS;
        const onUserActivity = () => {
            const wasIdle = isCurrentlyIdle();
            lastActivityAt = Date.now();
            if (wasIdle && !homeSawLive()) void pullLiveSnapshot();
        };
        const activityEvents: Array<keyof WindowEventMap> = ['mousemove', 'keydown', 'scroll', 'touchstart', 'click'];
        if (!isTvMode) {
            activityEvents.forEach((ev) => window.addEventListener(ev, onUserActivity, { passive: true }));
        }
        let pollTimer: number | null = null;
        const scheduleNextPoll = async () => {
            const route = await resolveDataPlane();
            if (cancelled) return;
            // TV e viste pubbliche aperte dal server del PC seguono SQLite quasi
            // in tempo reale. Il sito Internet legge invece il mirror Supabase
            // con un jitter che distribuisce le richieste dei visitatori: con le
            // letture dal mirror il coordinatore risponde mode=cloud anche in
            // modalità locale, quindi resta l'intervallo di 2 minuti scelto per
            // il piano gratuito di Supabase.
            const readsDirectlyFromLocal = route.mode === 'local'
                && route.publicReadMode !== 'cloud'
                && !!route.baseUrl;
            const delayMs = readsDirectlyFromLocal
                ? 1000
                : route.mode === 'local'
                    ? 12_000 + Math.floor(Math.random() * 6_000)
                    : 120_000 + Math.floor(Math.random() * 20_000);
            pollTimer = window.setTimeout(runPollLoop, delayMs);
        };
        const runPollLoop = async () => {
            if (homeSawLive()) return;
            if (!initialLoadDone) loadInitialSnapshot();
            else if (!isCurrentlyIdle()) await pullLiveSnapshot();
            if (!cancelled && !homeSawLive()) void scheduleNextPoll();
        };
        void scheduleNextPoll();
        return () => {
            cancelled = true;
            document.removeEventListener('visibilitychange', onVisiblePollLive);
            window.removeEventListener('focus', onVisiblePollLive);
            if (!isTvMode) {
                activityEvents.forEach((ev) => window.removeEventListener(ev, onUserActivity));
            }
            if (pollTimer !== null) window.clearTimeout(pollTimer);
        };
    }, [repo.source, tvMode, view, selectedTournament?.isLive]);

    useEffect(() => {
        if (translationDictionaries[language]) return;

        let cancelled = false;
        void loadTranslationDictionary(language)
            .then((dictionary) => {
                if (cancelled) return;
                setTranslationDictionaries((prev) => (prev[language] ? prev : { ...prev, [language]: dictionary }));
            })
            .catch(() => {
                // Fall back to the built-in IT/EN dictionaries without blocking the UI.
            });

        return () => {
            cancelled = true;
        };
    }, [language, translationDictionaries]);

    const t = useCallback((key: string) => getTranslationValue(translationDictionaries, language, key), [translationDictionaries, language]);
    const publicTournamentNavLabel = publicLiveTournament ? t('public_tournaments_live_nav') : undefined;
    const [menuOpen, setMenuOpen] = useState(false);

    useEffect(() => {
        const cleanupTransientShellUi = () => {
          const detected = detectAndroidWebViewRuntime();
          setAndroidWebViewRuntime(detected);
          if (!detected) return;
          document.documentElement.classList.add('flbp-android-webview');
          setMenuOpen(false);
          document.documentElement.classList.remove('overflow-hidden');
          document.body.classList.remove('overflow-hidden');
          document.documentElement.style.removeProperty('overflow');
          document.body.style.removeProperty('overflow');
        };
      
        const onVisible = () => requestAnimationFrame(cleanupTransientShellUi);
        const onVisibilityChange = () => {
          if (document.visibilityState === 'visible') onVisible();
        };
      
        window.addEventListener('pageshow', onVisible);
        window.addEventListener('flbp-native-resume', onVisible as EventListener);
        document.addEventListener('visibilitychange', onVisibilityChange);
      
        return () => {
          document.documentElement.classList.remove('flbp-android-webview');
          window.removeEventListener('pageshow', onVisible);
          window.removeEventListener('flbp-native-resume', onVisible as EventListener);
          document.removeEventListener('visibilitychange', onVisibilityChange);
        };
    }, []);

    const drawerStyle = React.useMemo<React.CSSProperties | undefined>(() => {
      if (!androidWebViewRuntime) return undefined;
    
      return {
        ['--flbp-drawer-w' as any]:
          'min(20rem, calc(100vw - var(--flbp-safe-left, env(safe-area-inset-left, 0px)) - var(--flbp-safe-right, env(safe-area-inset-right, 0px)) - 8px))',
        width: 'var(--flbp-drawer-w)',
        insetInlineStart: menuOpen ? '0px' : 'calc(-1 * var(--flbp-drawer-w))',
        paddingTop: 'max(12px, var(--flbp-safe-top, env(safe-area-inset-top, 0px)))',
        paddingBottom: 'max(12px, var(--flbp-safe-bottom, env(safe-area-inset-bottom, 0px)))',
      };
    }, [androidWebViewRuntime, menuOpen]);


    useEffect(() => {
        latestStateRef.current = state;
    }, [state]);

    useEffect(() => {
        const onDatabaseRestore = (event: Event) => {
            event.preventDefault();
            const request = (event as CustomEvent<DatabaseRestoreRequest>).detail;
            if (databaseRestoreSessionRef.current) {
                request.reject(new Error('Un ripristino è già in corso.'));
                return;
            }
            databaseRestorePausedRef.current = true;
            persistenceGenerationRef.current += 1;
            // Preserve the last not-yet-debounced edit if the restore is rejected.
            const hadPendingSave = saveTimeoutRef.current != null;
            if (hadPendingSave) {
                window.clearTimeout(saveTimeoutRef.current);
                saveTimeoutRef.current = null;
            }
            let syncControl: Awaited<ReturnType<typeof loadAutoDbSyncModule>> | null = null;
            const session = createDatabaseRestoreSession({
                ...request,
                prepare: async () => {
                    if (repo.source === 'remote' && (!repo.prepareForExternalRestore || !repo.completeExternalRestore)) {
                        throw new Error('Il repository non supporta il ripristino sicuro.');
                    }
                    if (hadPendingSave && !syncControl) repo.save(latestStateRef.current);
                    // Drain both sides even when one fails; cancellation cannot race a late preparation.
                    const results = await Promise.allSettled([
                        repo.prepareForExternalRestore?.(),
                        loadAutoDbSyncModule().then(async (sync) => {
                            syncControl = sync;
                            await sync.prepareAutoSyncForDatabaseRestore();
                        }),
                    ]);
                    const failed = results.find((result) => result.status === 'rejected');
                    if (failed?.status === 'rejected') throw failed.reason;
                },
                hydrate: async (receipt) => {
                    const row = await pullWorkspaceState({ source: 'App.databaseRestore.readback', kind: 'admin', requireVersion: true });
                    if (!row?.state || !row.updated_at) throw new Error('Snapshot ripristinato non ancora disponibile. Riprova la lettura.');
                    if (receipt.workspaceId && row.workspace_id !== receipt.workspaceId) throw new Error('Il workspace è cambiato durante il ripristino.');
                    if (receipt.version != null && (row.version == null || !Number.isSafeInteger(Number(row.version)) || Number(row.version) < receipt.version)) {
                        throw new Error('La lettura non contiene ancora la versione ripristinata.');
                    }
                    return { state: coerceAppState(row.state), row };
                },
                commit: async ({ state: restoredState, row }, receipt) => {
                    if (repo.completeExternalRestore) {
                        await repo.completeExternalRestore(restoredState, {
                            updatedAt: row.updated_at, version: row.version, operationId: receipt.operationId,
                            discardPendingDraft: true,
                        });
                    } else {
                        // LocalRepository has no network queue; replace its durable cache.
                        repo.save(restoredState);
                    }
                    latestStateRef.current = restoredState;
                    skipNextPersistRef.current = true;
                    remoteAppliedRef.current = true;
                    lastRemoteUpdatedAtRef.current = row.updated_at || null;
                    setRemoteBaseUpdatedAt(row.updated_at || null);
                    clearPublicDataCache();
                    setPublicDbState(null);
                    setSelectedTournament(null);
                    try {
                        localStorage.removeItem('flbp_remote_update_available');
                        localStorage.removeItem(SELECTED_TOURNAMENT_KEY);
                    } catch { /* UI cache cleanup is best effort. */ }
                    setState(restoredState);
                    // Discard forms/editors whose draft state was based on the old database.
                    setAdminSnapshotRevision((revision) => revision + 1);
                },
                resume: (committed) => {
                    syncControl?.finishAutoSyncDatabaseRestore(committed);
                    repo.resumeAfterExternalRestore?.();
                    databaseRestorePausedRef.current = false;
                    databaseRestoreSessionRef.current = null;
                },
                status: setDatabaseRestoreStatus,
            });
            databaseRestoreSessionRef.current = session;
            void session.retry();
        };
        window.addEventListener(DATABASE_RESTORE_EVENT, onDatabaseRestore);
        return () => window.removeEventListener(DATABASE_RESTORE_EVENT, onDatabaseRestore);
    }, [repo]);

    useEffect(() => {
        // During the remote DB-first bootstrap we avoid persisting any intermediate local snapshot
        // that could accidentally overwrite a newer DB state.
        if (remoteBootstrapActiveRef.current || databaseRestorePausedRef.current) return;

        // When we just hydrated from DB, avoid immediately writing the same snapshot back.
        if (skipNextPersistRef.current) {
            skipNextPersistRef.current = false;
            return;
        }

        if (saveTimeoutRef.current) {
            window.clearTimeout(saveTimeoutRef.current);
        }
        const persistenceGeneration = persistenceGenerationRef.current;
        saveTimeoutRef.current = window.setTimeout(() => {
            saveTimeoutRef.current = null;
            if (databaseRestorePausedRef.current || persistenceGeneration !== persistenceGenerationRef.current) return;
            persistDebouncedState();
        }, 50);

        return () => {
            if (saveTimeoutRef.current) {
                window.clearTimeout(saveTimeoutRef.current);
                saveTimeoutRef.current = null;
            }
        };
    }, [state, persistDebouncedState]);

    useEffect(() => {
        const checkpointLocally = () => {
            if (databaseRestorePausedRef.current) return;
            // Lifecycle events are not a safe time for network writes: a stale
            // tab can race the active writer while the browser is unloading.
            // Only persist a change that was still waiting for the normal
            // debounce; RemoteRepository stores the draft synchronously and
            // retries after the page becomes active again.
            if (saveTimeoutRef.current) {
                window.clearTimeout(saveTimeoutRef.current);
                saveTimeoutRef.current = null;
                try { repo.save(latestStateRef.current); }
                catch { /* State remains in memory; the Admin error banner offers export. */ }
            }
        };

        const onLiveStateCommitted = (event: Event) => {
            if (databaseRestorePausedRef.current) return;
            const persistenceGeneration = persistenceGenerationRef.current;
            const detail = (event as CustomEvent<{
                state?: AppState;
                skipStructuredSync?: boolean;
                snapshotOnly?: boolean;
                skipRepositoryPersist?: boolean;
                readBackCommit?: boolean;
                requireDurableRepositoryCommit?: boolean;
                reviewedDraft?: ReviewedDraftReconciliation;
                committedUpdatedAt?: string | null;
                committedVersion?: number | null;
                committedOperationId?: string | null;
                discardPendingDraft?: boolean;
                resolveDurableCommit?: (state: AppState) => void;
                rejectDurableCommit?: (error: Error) => void;
            }>).detail;
            const nextState = detail?.state;
            if (!nextState) return;
            if (detail?.requireDurableRepositoryCommit) {
                if (detail.reviewedDraft && stableStateSerialize(coerceAppState(latestStateRef.current))
                    !== stableStateSerialize(coerceAppState(detail.reviewedDraft.expectedDraftState))) {
                    detail.rejectDurableCommit?.(new Error('La bozza è cambiata. Ripeti il confronto.'));
                    return;
                }
                // Award/archive confirmations must be shown only after the
                // repository has confirmed the durable local/cloud commit.
                // Persist the supplied snapshot directly and suppress the
                // normal React-state debounce that will follow on success.
                if (!detail.reviewedDraft) skipNextPersistRef.current = true;
                if (saveTimeoutRef.current) {
                    window.clearTimeout(saveTimeoutRef.current);
                    saveTimeoutRef.current = null;
                }
                void (async () => {
                    try {
                        let flushedState: AppState | void;
                        if (detail.reviewedDraft) {
                            if (!repo.reconcileDraft) throw new Error('Il recupero selettivo richiede il database principale.');
                            flushedState = await repo.reconcileDraft(nextState, detail.reviewedDraft);
                        } else {
                            repo.save(nextState);
                            flushedState = await repo.flush?.();
                        }
                        if (hasRemoteDraftCache() || (repo.source === 'remote' && !flushedState)) {
                            throw new Error('Il salvataggio resta nella coda durevole e non è ancora stato confermato.');
                        }
                        if (databaseRestorePausedRef.current || persistenceGeneration !== persistenceGenerationRef.current) {
                            throw new Error('Salvataggio superato da un ripristino database.');
                        }
                        const confirmedState = flushedState || nextState;
                        if (detail.snapshotOnly) {
                            if (confirmedState.tournament) throw new Error(t('admin_cancel_live_changed'));
                            loadedAutoDbSyncModule?.replacePendingAutoStructuredSync(null);
                            latestStateRef.current = confirmedState;
                            skipNextPersistRef.current = true;
                            setSelectedTournament(null);
                            setPublicDbState(current => current ? { ...current, tournament: null, tournamentMatches: [] } : null);
                            setState(confirmedState);
                            detail.resolveDurableCommit?.(confirmedState);
                            return;
                        }
                        detail.resolveDurableCommit?.(confirmedState);
                        if (!detail.skipStructuredSync) {
                            await loadAutoDbSyncModule().then(({ flushAutoStructuredSync }) => {
                                if (databaseRestorePausedRef.current || persistenceGeneration !== persistenceGenerationRef.current) return;
                                return flushAutoStructuredSync(confirmedState, { force: true });
                            });
                        } else {
                            // The caller exports this confirmed state itself; an
                            // older queued export must not follow it.
                            loadedAutoDbSyncModule?.replacePendingAutoStructuredSync(confirmedState);
                        }
                    } catch (error) {
                        if (detail.snapshotOnly) skipNextPersistRef.current = false;
                        detail.rejectDurableCommit?.(
                            error instanceof Error ? error : new Error(String(error))
                        );
                    }
                })();
                return;
            }
            if (detail?.skipRepositoryPersist) {
                skipNextPersistRef.current = true;
                // Already committed by an RPC (admin report, recovery, download)
                // that also updates the normalized rows: drop the older queue.
                loadedAutoDbSyncModule?.replacePendingAutoStructuredSync(null);
                repo.acknowledgeExternalCommit?.(nextState, {
                    updatedAt: detail.committedUpdatedAt || undefined,
                    version: detail.committedVersion ?? null,
                    operationId: detail.committedOperationId ?? null,
                    readBack: detail.readBackCommit === true,
                    discardPendingDraft: detail.discardPendingDraft === true,
                });
            }
            if (repo.source === 'local') {
                try { repo.save(nextState); }
                catch { return; }
            }
            if (detail?.skipStructuredSync) return;
            void loadAutoDbSyncModule().then(({ flushAutoStructuredSync }) => {
                if (databaseRestorePausedRef.current || persistenceGeneration !== persistenceGenerationRef.current) return;
                return flushAutoStructuredSync(nextState, { force: true });
            }).catch(() => {
                // Best-effort: the normal autosave path still runs.
            });
        };

        // Checkpoint only; never push a full snapshot during page teardown.
        window.addEventListener('beforeunload', checkpointLocally);
        window.addEventListener('pagehide', checkpointLocally);
        window.addEventListener('flbp:live-state-committed', onLiveStateCommitted as EventListener);

        const onVis = () => {
            if (document.visibilityState === 'hidden') checkpointLocally();
        };
        document.addEventListener('visibilitychange', onVis);

        return () => {
            window.removeEventListener('beforeunload', checkpointLocally);
            window.removeEventListener('pagehide', checkpointLocally);
            window.removeEventListener('flbp:live-state-committed', onLiveStateCommitted as EventListener);
            document.removeEventListener('visibilitychange', onVis);
        };
    }, []);

    useEffect(() => {
        const warnOnUnsyncedChanges = (e: BeforeUnloadEvent) => {
            if (!hasRemoteDraftCache()) return;
            e.preventDefault();
            e.returnValue = '';
        };

        window.addEventListener('beforeunload', warnOnUnsyncedChanges);
        return () => {
            window.removeEventListener('beforeunload', warnOnUnsyncedChanges);
        };
    }, []);

    useEffect(() => {
        try { localStorage.removeItem(VIEW_KEY); } catch {}
    }, []);

    useEffect(() => {
        // Window-scoped signal used by RemoteRepository to decide whether a
        // full workspace draft is an intentional Admin edit. sessionStorage is
        // deliberately per-window: a public/TV tab must not become a writer
        // merely because another tab opened the Admin area.
        const activeView = String(view || 'home');
        try { sessionStorage.setItem('flbp_active_view_v1', activeView); } catch {}
        // The native Windows shell may be restarted by an operator or by an
        // update. Persist navigation only there; browser tabs remain isolated
        // and no authentication material is written to localStorage.
        if (isNativeWindowsShell()) {
            try { localStorage.setItem('flbp_active_view_v1', activeView); } catch {}
        }
    }, [view]);

    useEffect(() => {
        try {
            if (sessionStorage.getItem(POST_RELOAD_VIEW_KEY) && !isDedicatedTvProjection && !hasPlayerSupabaseAuthPayloadInUrl()) {
                window.history.replaceState(window.history.state, '', routeUrl(view, routeTournamentId));
            }
            sessionStorage.removeItem(POST_RELOAD_VIEW_KEY);
        } catch {}
    }, []);

    useEffect(() => {
        try { localStorage.setItem(LANG_KEY, language); } catch {}
        // Keep the document language/direction in sync (index.html ships lang="it").
        try {
            document.documentElement.lang = language;
            document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
        } catch {}
    }, [language]);

    useEffect(() => {
        if (repo.source !== 'local') return;
        const onStorage = (e: StorageEvent) => {
            if (e.key === 'beer_pong_app_state') {
                setState(repo.load());
            }
        };
        window.addEventListener('storage', onStorage);
        return () => window.removeEventListener('storage', onStorage);
    }, [repo]);

    useEffect(() => {
        if (nativeWindowsShell && !isDedicatedTvProjection) {
            try { localStorage.removeItem('flbp_tv_mode'); } catch {}
        }
    }, [isDedicatedTvProjection, nativeWindowsShell]);

    useEffect(() => {
        const bestEffortDisableSWForTv = async () => {
            try {
                if (!('serviceWorker' in navigator)) return;
                // If offline, do not purge caches: TV requires network anyway, but we avoid
                // breaking an already-loaded offline session.
                if (navigator.onLine === false) return;
                // Ask the SW (if controlling) to clear its caches.
                try { navigator.serviceWorker.controller?.postMessage({ type: 'CLEAR_CACHES' }); } catch {}
                // Unregister all SW registrations for this origin.
                try {
                    const regs = await navigator.serviceWorker.getRegistrations();
                    await Promise.all(regs.map(r => r.unregister().catch(() => false)));
                } catch {}
                // Clear caches from window context (same-origin only).
                try {
                    const w = window as any;
                    if (w.caches && typeof w.caches.keys === 'function') {
                        const keys = await w.caches.keys();
                        await Promise.all(keys.map((k: string) => w.caches.delete(k)));
                    }
                } catch {}
            } catch {
                // ignore
            }
        };

        if (isDedicatedTvProjection) {
            if (tvMode) void bestEffortDisableSWForTv();
            return;
        }

        if (tvMode) {
            try { localStorage.setItem('flbp_tv_mode', tvMode); } catch {}
            // TV mode is sacred: keep it as "fresh" as possible.
            // Best-effort: unregister SW and clear caches to avoid stale builds.
            void bestEffortDisableSWForTv();
        } else {
            try { localStorage.removeItem('flbp_tv_mode'); } catch {}
        }
    }, [isDedicatedTvProjection, tvMode]);

    const handleExitTv = useCallback(() => {
        if (isDedicatedTvProjection) {
            // Projection windows are opened by the desktop shell. If closing is
            // momentarily refused, keep rendering TV instead of exposing Admin.
            window.close();
            return;
        }
        setTvMode(null);
    }, [isDedicatedTvProjection]);

    const switchTvMode = useCallback((mode: TvProjection) => {
        setTvMode(mode);
        if (!isDedicatedTvProjection) return;
        try {
            const nextUrl = buildTvProjectionUrl(window.location.href, mode);
            window.history.replaceState(window.history.state, '', nextUrl);
        } catch {
            // The current projection remains usable even if its URL cannot be updated.
        }
    }, [isDedicatedTvProjection]);

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
             if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)) return;

             if (!tvMode) return;

             // TV is read-only: keyboard-only navigation is allowed, but we keep the UI clean.
              // (Controls are documented in docs/manuale_utente.md)
              if (e.key === 'Escape') {
                  handleExitTv();
                  return;
              }

             if (e.key === '1') switchTvMode('groups');
             if (e.key === '2') switchTvMode('groups_bracket');
             if (e.key === '3') switchTvMode('bracket');
             if (e.key === '4') switchTvMode('scorers');
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [handleExitTv, switchTvMode, tvMode]);
    const handleEnterTv = (mode: TvProjection) => {
        if (nativeWindowsShell) {
            window.open(buildTvProjectionUrl(window.location.href, mode), '_blank');
            return;
        }
        if (isDraftNavigationPending()) return;
        void requestDraftNavigation(() => {
            ++routeNavigationRequestRef.current;
            setTvMode(mode);
        });
    };

    const handleViewTournament = (tournament: TournamentData, isLive: boolean) => {
        void navigateToView('tournament_detail', { tournament: { data: tournament, isLive } });
    };

    const adminStateGeneration = persistenceGenerationRef.current;
    const applyAdminState = useCallback((next: AppState) => {
        if (databaseRestorePausedRef.current || adminStateGeneration !== persistenceGenerationRef.current) return;
        latestStateRef.current = next;
        const removedLiveTournament = Boolean(state.tournament && !next.tournament);
        if (removedLiveTournament) {
            setSelectedTournament((current) => (current?.isLive ? null : current));
            setPublicDbState((current) => {
                if (!current?.tournament && !(current?.tournamentMatches || []).length) return current;
                return { ...current, tournament: null, tournamentMatches: [] };
            });
            try {
                const raw = localStorage.getItem(SELECTED_TOURNAMENT_KEY);
                const parsed = raw ? JSON.parse(raw) : null;
                if (parsed?.isLive) localStorage.removeItem(SELECTED_TOURNAMENT_KEY);
            } catch {
                // ignore stale selected tournament cache
            }
        }
        setState(next);
    }, [SELECTED_TOURNAMENT_KEY, state.tournament, adminStateGeneration]);

    useEffect(() => {
        if (tvMode) return;
        if (!['home', 'leaderboard', 'hof', 'tournament', 'tournament_detail'].includes(view)) return;
        if (isLocalOnlyMode()) return;
        if (!getSupabaseConfig()) return;

        let cancelled = false;
        let idleId: number | null = null;
        let timeoutId: number | null = null;

        const schedule = (cb: () => void) => {
            if (typeof window === 'undefined') return;
            const anyWindow = window as Window & { requestIdleCallback?: (callback: () => void, opts?: { timeout?: number }) => number };
            if (typeof anyWindow.requestIdleCallback === 'function') {
                idleId = anyWindow.requestIdleCallback(() => {
                    idleId = null;
                    cb();
                }, { timeout: 1600 });
                return;
            }
            timeoutId = window.setTimeout(() => {
                timeoutId = null;
                cb();
            }, 900);
        };

        schedule(() => {
            if (cancelled) return;
            const today = todayVisitKey();
            const nowTs = Date.now();
            const pendingWindowMs = 15_000;

            try {
                if (window.sessionStorage.getItem(SITE_VISIT_SESSION_KEY) === '1') return;
            } catch {
                // If sessionStorage is blocked, continue with best effort localStorage checks.
            }

            try {
                if (window.localStorage.getItem(SITE_VISIT_DAY_KEY) === today) {
                    try { window.sessionStorage.setItem(SITE_VISIT_SESSION_KEY, '1'); } catch {}
                    return;
                }
                const pendingRaw = window.localStorage.getItem(SITE_VISIT_PENDING_KEY);
                const pendingTs = pendingRaw ? Number(pendingRaw) : 0;
                if (Number.isFinite(pendingTs) && pendingTs > 0 && (nowTs - pendingTs) < pendingWindowMs) {
                    return;
                }
                window.localStorage.setItem(SITE_VISIT_PENDING_KEY, String(nowTs));
            } catch {
                // localStorage may be unavailable; continue with best effort request.
            }

            try {
                window.sessionStorage.setItem(SITE_VISIT_SESSION_KEY, '1');
            } catch {
                // sessionStorage may be unavailable; keep best effort request active.
            }

            void getSupabasePublicOps().then(({ trackPublicSiteView }) => trackPublicSiteView(today))
                .then((result) => {
                    if (cancelled) return;
                    const trackedDay = String(result?.view_date || today || '').trim() || today;
                    try {
                        window.localStorage.setItem(SITE_VISIT_DAY_KEY, trackedDay);
                        window.localStorage.removeItem(SITE_VISIT_PENDING_KEY);
                    } catch {}
                })
                .catch(() => {
                    try {
                        window.sessionStorage.removeItem(SITE_VISIT_SESSION_KEY);
                        window.localStorage.removeItem(SITE_VISIT_PENDING_KEY);
                    } catch {}
                });
        });

        return () => {
            cancelled = true;
            if (idleId !== null) {
                const anyWindow = window as Window & { cancelIdleCallback?: (handle: number) => void };
                if (typeof anyWindow.cancelIdleCallback === 'function') {
                    anyWindow.cancelIdleCallback(idleId);
                }
            }
            if (timeoutId !== null) window.clearTimeout(timeoutId);
        };
    }, [SITE_VISIT_DAY_KEY, SITE_VISIT_PENDING_KEY, SITE_VISIT_SESSION_KEY, tvMode, view]);

    useEffect(() => {
        if (view !== 'tournament_detail' || selectedTournament) return;
        let id = routeTournamentId;
        if (!id) {
            // Recover tournament selections from older sessions and bookmarks.
            try {
                const previous = localStorage.getItem(SELECTED_TOURNAMENT_KEY);
                if (previous) id = String(JSON.parse(previous).id || '').trim();
            } catch {}
        }
        const live = stateForPublicViews.tournament;
        const data = live?.id === id ? live : publicEditionHistory(stateForPublicViews).find(tournament => tournament.id === id);
        if (data) setSelectedTournament({ data, isLive: live?.id === data.id });
    }, [view, routeTournamentId, selectedTournament, stateForPublicViews]);

    if (tvMode) {
        return (
            <LanguageContext.Provider value={language}>
                <TranslationDictionariesContext.Provider value={translationDictionaries}>
                <React.Suspense
                    fallback={
                        <div className="min-h-screen bg-black text-white flex items-center justify-center p-6">
                            <div className="text-center">
                                <div className="text-2xl md:text-3xl font-black tracking-tight">{t('loading_tv')}</div>
                                <div className="text-sm md:text-base opacity-80 mt-2">{t('broadcast_mode')}</div>
                            </div>
                        </div>
                    }
                >
                    <UiErrorBoundary
                        title={t('tv_signal_title')}
                        onReset={handleExitTv}
                        autoResetMs={15_000}
                    >
                        <TvViewLazy 
                            state={stateForPublicViews} 
                            mode={tvMode} 
                            onExit={handleExitTv}
                        />
                    </UiErrorBoundary>
                </React.Suspense>
                </TranslationDictionariesContext.Provider>
            </LanguageContext.Provider>
        );
    }

    const renderHome = () => {
        const live = publicLiveTournament;
        const teams = live?.teams?.length ? live.teams : stateForPublicViews.teams;
        return (
            <Home
                onNavigate={nextView => { void navigateToView(nextView); }}
                onOpenTournament={id => {
                    const tournament = live?.id === id ? live : publicHistory.find(edition => edition.id === id);
                    if (tournament) handleViewTournament(tournament, live?.id === id);
                }}
                liveTournament={live ? {
                    id: live.id,
                    name: live.name,
                    date: live.startDate,
                    teamsCount: teams.filter(team => !team.hidden && !team.isBye && !['BYE', 'TBD'].includes(String(team.name || '').trim().toUpperCase())).length,
                    formatLabel: t(live.type === 'groups_elimination' ? 'format_groups_elimination_short' : live.type === 'round_robin' ? 'format_round_robin' : 'format_elimination'),
                } : undefined}
                fanta={getFantaHomeNotice(stateForPublicViews)}
                lastChampion={publicWinners.lastChampion}
                recentTournaments={publicHistory.slice(0, 3).map(edition => ({
                    id: edition.id,
                    name: edition.name,
                    date: edition.startDate,
                    winnerTeamName: publicWinners.winnersById.get(edition.id),
                }))}
            />
        );
    };

    const renderView = () => {
        switch(view) {
            case 'home':
                return renderHome();
            case 'leaderboard':
                return (
                    <React.Suspense fallback={<RouteViewFallback /> }>
                        <LeaderboardLazy stateOverride={stateForPublicViews} returnToListRequest={leaderboardReturnRequest} />
                    </React.Suspense>
                );
            case 'hof':
                return (
                    <React.Suspense fallback={<RouteViewFallback /> }>
                        <HallOfFameLazy stateOverride={stateForPublicViews} />
                    </React.Suspense>
                );
            case 'tournament_detail':
                if (selectedTournament) {
                    const id = selectedTournament.data.id;
                    const snapshotTournament = selectedTournament.isLive
                        ? stateForPublicViews.tournament
                        : publicEditionHistory(stateForPublicViews).find(t => t.id === id);

                    const data = snapshotTournament || selectedTournament.data;
                    const snapshotMatches = snapshotTournament?.matches || (snapshotTournament?.rounds ? snapshotTournament.rounds.flat() : []);
                    const matches = (selectedTournament.isLive ? stateForPublicViews.tournamentMatches : (snapshotMatches || selectedTournament.data.matches || [])) || [];

                    return (
                        <React.Suspense fallback={<RouteViewFallback />}>
                            <PublicTournamentDetailLazy
                                key={data.id}
                                initialData={data}
                                initialMatches={matches}
                                teams={selectedTournament.isLive ? (snapshotTournament?.teams?.length ? snapshotTournament.teams : stateForPublicViews.teams) : (snapshotTournament?.teams || selectedTournament.data.teams || [])}
                                isLive={selectedTournament.isLive}
                                onBack={() => { void navigateToView('tournament'); }}
                                logo={stateForPublicViews.logo}
                                hallOfFame={stateForPublicViews.hallOfFame}
                                playerAliases={stateForPublicViews.playerAliases}
                                publicState={stateForPublicViews}
                            />
                        </React.Suspense>
                    );
                }
                // The public archive remains usable while a shared tournament link hydrates.
            case 'tournament':
                {
                    const liveTournament = stateForPublicViews.tournament || null;
                    const history = publicHistory;
                    return (
                        <React.Suspense fallback={<RouteViewFallback /> }>
                            <PublicTournamentsLazy
                                liveTournament={liveTournament}
                                history={history}
                                winnersById={publicWinners.winnersById}
                                liveMatches={stateForPublicViews.tournamentMatches || []}
                                liveTeams={(stateForPublicViews.tournament?.teams && stateForPublicViews.tournament.teams.length) ? stateForPublicViews.tournament.teams : (stateForPublicViews.teams || [])}
                                onViewTournament={handleViewTournament}
                            />
                        </React.Suspense>
                    );
                }
            case 'admin':
                return (
                    <React.Suspense
                        fallback={<RouteViewFallback immediate />}
                    >
                        <UiErrorBoundary
                            title={t('admin_ui_error_title')}
                            onReset={() => {
                                // Best-effort: clear admin session + last-view state to avoid crash loops
                                try { sessionStorage.removeItem('flbp_admin_section'); } catch {}
                                try { sessionStorage.removeItem('flbp_admin_last_live_tab'); } catch {}
                                try { sessionStorage.removeItem('flbp_admin_data_subtab'); } catch {}
                                try { sessionStorage.removeItem('flbp_admin_integrations_subtab'); } catch {}
                                try { sessionStorage.removeItem('flbp_monitor_bracket_zoom'); } catch {}
                                void navigateToView('home');
                            }}
                        >
                            <AdminDashboardLazy key={adminSnapshotRevision} state={state} setState={applyAdminState} onEnterTv={handleEnterTv} />
                        </UiErrorBoundary>
                    </React.Suspense>
                );
            case 'referees_area': {
                const refereesState = state.tournament
                    ? state
                    : (publicDbState?.tournament ? publicDbState : state);
                return (
                    <React.Suspense fallback={<RouteViewFallback /> }>
                        <RefereesAreaLazy
                            state={refereesState}
                            setState={setState}
                            onBack={() => { void navigateToView('home'); }}
                        />
                    </React.Suspense>
                );
            }
            case 'fantabeerpong':
                return (
                    <React.Suspense fallback={<RouteViewFallback /> }>
                        <FantaBeerpongLazy
                            playerSession={playerPresence}
                            onSignIn={() => { void navigateToView('player_area'); }}
                            onBack={() => { void navigateToView(fantaOriginViewRef.current); }}
                        />
                    </React.Suspense>
                );
            case 'player_area':
                return (
                    <React.Suspense fallback={<RouteViewFallback /> }>
                        <UiErrorBoundary
                            title={t('player_area')}
                            onReset={() => {
                                try { localStorage.removeItem(VIEW_KEY); } catch {}
                                try { localStorage.removeItem('flbp_player_preview_accounts_v1'); } catch {}
                                try { localStorage.removeItem('flbp_player_preview_session_v1'); } catch {}
                                try { localStorage.removeItem('flbp_player_preview_profiles_v1'); } catch {}
                                try { localStorage.removeItem('flbp_player_preview_calls_v1'); } catch {}
                                clearPlayerSupabaseSession();
                                void navigateToView('home');
                            }}
                        >
                            <PlayerAreaLazy
                                state={stateForPlayerArea}
                                onOpenReferees={() => { void navigateToView('referees_area'); }}
                                onOpenTournament={(tournamentId) => {
                                    const liveTournament = stateForPlayerArea.tournament;
                                    if (liveTournament?.id === tournamentId) {
                                        handleViewTournament(liveTournament, true);
                                        return;
                                    }
                                    const archivedTournament = (stateForPlayerArea.tournamentHistory || [])
                                        .find((tournament) => tournament.id === tournamentId);
                                    if (archivedTournament) {
                                        handleViewTournament(archivedTournament, false);
                                    }
                                }}
                            />
                        </UiErrorBoundary>
                    </React.Suspense>
                );
            default:
                return renderHome();
        }
    };

        const isPublicView = ['home','leaderboard','hof','tournament','tournament_detail','fantabeerpong'].includes(view);
    const isToolsView = view === 'admin' || view === 'referees_area' || view === 'player_area';

    const hasDbIssue = !!((dbDiag as any)?.lastConflictAt || hasVisibleDbError);
    const dbIssueTitle = (dbDiag as any)?.lastConflictAt
        ? t('db_conflict_detected')
        : (hasVisibleDbError ? t('db_issue') : t('open_data_management'));

    const openDbPersistence = () => {
        try { window.sessionStorage.setItem('flbp_admin_section', 'data'); } catch {}
        try { window.sessionStorage.setItem('flbp_admin_data_main_section', 'sync'); } catch {}
        void navigateToView('admin');
        try {
            window.dispatchEvent(new CustomEvent('flbp:open-data-persistence'));
        } catch {
            // ignore
        }
    };

    const openDataViews = () => {
        try { window.sessionStorage.setItem('flbp_admin_section', 'data'); } catch {}
        try { window.sessionStorage.setItem('flbp_admin_data_main_section', 'views'); } catch {}
        void navigateToView('admin');
        try {
            window.dispatchEvent(new CustomEvent('flbp:open-data-views'));
        } catch {
            // ignore
        }
    };

    const menuItemClass = (active: boolean) => {
        return `w-full text-left px-3 py-2.5 text-sm rounded-xl font-black transition flex items-center gap-3 border focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/50 ${active
            ? 'bg-beer-100/60 text-slate-900 border-beer-300'
            : 'text-slate-800 border-transparent hover:bg-slate-50'}`;
    };

    const publicNavItemClass = (active: boolean) => {
        return `inline-flex items-center gap-2 px-2 py-2 sm:px-3 rounded-xl text-sm font-black transition border focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/60 ${active
            ? 'bg-white/10 text-white border-white/20'
            : 'text-white/80 border-transparent hover:bg-white/5 hover:text-white'}`;
    };
    const mobileBottomNavItemClass = (_active: boolean) =>
        'flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-0.5 py-2 text-center text-[10px] leading-tight font-black uppercase tracking-tight transition focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/60';
    const mobileBottomNavIconClass = (active: boolean) =>
        `flex h-7 w-7 items-center justify-center rounded-xl transition ${
            active ? 'bg-slate-950 text-white shadow-sm' : 'text-slate-500'
        }`;
    const mobileBottomNavLabelClass = (active: boolean) =>
        active ? 'text-slate-950' : 'text-slate-500';

    const handleGlobalSignOut = async () => {
        if (!playerPresence) return;
        if (!hasUnsavedDraft() && !window.confirm(t('logout_confirm') || 'Sei sicuro di voler uscire?')) return;

        await requestDraftNavigation(() => {
            try { sessionStorage.removeItem('flbp_admin_legacy_authed'); } catch {}
            const signOut = signOutCurrentSupabaseSessions();
            signOutPlayerPreviewSession();
            setPlayerPresence(null);
            return signOut;
        });
    };



    const showMobileBottomNav = ['home', 'leaderboard', 'hof', 'tournament', 'tournament_detail', 'player_area', 'fantabeerpong'].includes(view);

    return (
        <LanguageContext.Provider value={language}>
            <TranslationDictionariesContext.Provider value={translationDictionaries}>
            {databaseRestoreStatus && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-modal="true" aria-labelledby="database-restore-title">
                    <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl" aria-live="polite">
                        <h2 id="database-restore-title" className="text-xl font-black">Ripristino database</h2>
                        <p className="mt-3 text-sm text-slate-700">{databaseRestoreStatus.error
                            ? 'I salvataggi restano sospesi. Completa il recupero prima di continuare.'
                            : 'Attendi: salvataggi in pausa, ripristino e verifica dello snapshot in corso.'}</p>
                        {databaseRestoreStatus.error && <>
                            <p className="mt-3 break-words text-sm text-red-700">{databaseRestoreStatus.error}</p>
                            <div className="mt-5 flex flex-wrap gap-3">
                                <button type="button" autoFocus className="rounded-xl bg-slate-900 px-4 py-2 font-bold text-white" onClick={() => { void databaseRestoreSessionRef.current?.retry(); }}>Riprova recupero</button>
                                {databaseRestoreStatus.canCancel && <button type="button" className="rounded-xl border border-slate-300 px-4 py-2 font-bold" onClick={() => databaseRestoreSessionRef.current?.cancel()}>Annulla ripristino</button>}
                            </div>
                        </>}
                    </div>
                </div>
            )}
            <div ref={(element) => { if (element) element.inert = !!databaseRestoreStatus; }} className="min-h-screen bg-slate-50 text-slate-900 font-sans">
                <GlobalPlayerCallNotice
                    playerPresence={playerPresence}
                    onOpenPlayerArea={() => { void navigateToView('player_area'); }}
                    isAndroidWebViewRuntime={androidWebViewRuntime}
                />
                {/* Main Layout */}
                <div className="pb-24" style={{ '--flbp-main-header-height': `${mainHeaderHeight}px` } as React.CSSProperties}>
                    {/* Top Bar */}
                    <header ref={setMainHeader} className={isPublicView
                        ? "sticky top-0 z-20 bg-slate-950/90 backdrop-blur-md text-white border-b border-white/10 shadow-sm"
                        : "sticky top-0 z-20 bg-slate-50/70 backdrop-blur-md border-b border-slate-200/60 shadow-sm"}>
                        <div className="max-w-7xl mx-auto px-2 sm:px-4 md:px-6 py-3 md:py-4 flex flex-wrap items-center justify-between gap-2 lg:gap-3">
                            <div className="flex items-center gap-2 min-w-0">
                                <button
                                    aria-label={t('open_menu')}
                                    onClick={() => setMenuOpen(true)}
                                    className={isPublicView
                                        ? "bg-white/10 p-2.5 sm:p-3 rounded-xl border border-white/10 hover:bg-white/15 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/60"
                                        : "bg-white p-2.5 sm:p-3 rounded-xl shadow-sm border border-slate-200 hover:bg-slate-50 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/50"}
                                >
                                    <Menu className={isPublicView ? "w-6 h-6 text-white" : "w-6 h-6 text-slate-700"} />
                                </button>

                                {isPublicView ? (
                                    <button
                                        onClick={() => { void navigateToView('home'); }}
                                        onMouseEnter={() => primeViewChunk('home')}
                                        onFocus={() => primeViewChunk('home')}
                                        className="flex items-center lg:items-start gap-1.5 sm:gap-2.5 shrink-0 hover:opacity-95 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/60 rounded-xl px-2 py-1"
                                        aria-label={t('go_home')}
                                    >
                                        <img
                                            src="/flbp_logo.svg"
                                            alt="FLBP"
                                            className="w-10 h-10 shrink-0 sm:w-14 sm:h-14 xl:w-16 xl:h-16 drop-shadow-[0_10px_24px_rgba(2,6,23,0.24)]"
                                        />
                                        <div className="min-w-0 flex flex-col leading-none">
                                            <div className="font-black text-xl md:text-2xl uppercase tracking-tight text-beer-500">FLBP</div>
                                            <PublicBrandStack responsiveClassName="hidden xl:block" className="mt-1" />
                                        </div>
                                    </button>
                                ) : (
                                    <div className="hidden sm:flex items-center gap-2">
                                        <div className="font-black text-lg md:text-xl uppercase tracking-tight text-slate-800">
                                            FLBP
                                        </div>
                                        <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border border-slate-200 bg-white text-slate-700">
                                            {view === 'admin' ? t('admin') : view === 'referees_area' ? t('referees_area') : t('player_area')}
                                        </span>
                                    </div>
                                )}

                            </div>

                            {isPublicView ? (
                                <nav className="order-last hidden w-full min-w-0 flex-wrap items-center justify-center gap-1 md:flex xl:order-none xl:w-auto xl:flex-1" aria-label={t('public_nav')}>
                                    <button
                                        aria-current={view === 'home' ? 'page' : undefined}
                                        onClick={() => { void navigateToView('home'); }}
                                        onMouseEnter={() => primeViewChunk('home')}
                                        onFocus={() => primeViewChunk('home')}
                                        className={publicNavItemClass(view === 'home')}
                                    >
                                        <HomeIcon className="w-4 h-4" />
                                        <span>{t('dashboard')}</span>
                                    </button>
                                    <button
                                        aria-label={publicTournamentNavLabel}
                                        aria-current={view === 'tournament' || view === 'tournament_detail' ? 'page' : undefined}
                                        onClick={() => { void navigateToView('tournament'); }}
                                        onMouseEnter={() => primeViewChunk('tournament')}
                                        onFocus={() => primeViewChunk('tournament')}
                                        className={publicNavItemClass(view === 'tournament' || view === 'tournament_detail')}
                                    >
                                        <Swords className="w-4 h-4" />
                                        <span>{t('tournaments')}</span>
                                        {publicLiveTournament && (
                                            <span aria-hidden="true" className="inline-flex items-center gap-1 text-[10px] font-black uppercase text-red-200">
                                                <span className="h-1.5 w-1.5 rounded-full bg-red-400" />{t('live_badge')}
                                            </span>
                                        )}
                                    </button>
                                    <button
                                        aria-current={view === 'leaderboard' ? 'page' : undefined}
                                        onClick={() => { void navigateToView('leaderboard'); }}
                                        onMouseEnter={() => primeViewChunk('leaderboard')}
                                        onFocus={() => primeViewChunk('leaderboard')}
                                        className={publicNavItemClass(view === 'leaderboard')}
                                    >
                                        <BarChart3 className="w-4 h-4" />
                                        <span>{t('historical')}</span>
                                    </button>
                                    <button
                                        aria-current={view === 'hof' ? 'page' : undefined}
                                        onClick={() => { void navigateToView('hof'); }}
                                        onMouseEnter={() => primeViewChunk('hof')}
                                        onFocus={() => primeViewChunk('hof')}
                                        className={publicNavItemClass(view === 'hof')}
                                    >
                                        <Trophy className="w-4 h-4" />
                                        <span>{t('hof')}</span>
                                    </button>
                                    <button
                                        aria-current={view === 'fantabeerpong' ? 'page' : undefined}
                                        onClick={() => { void navigateToView('fantabeerpong'); }}
                                        onMouseEnter={() => primeViewChunk('fantabeerpong')}
                                        onFocus={() => primeViewChunk('fantabeerpong')}
                                        className={publicNavItemClass(view === 'fantabeerpong')}
                                    >
                                        <Shield className="w-4 h-4" />
                                        <span>{t('fanta_brand')}</span>
                                        <span className="rounded-full border border-amber-300/60 bg-amber-100/90 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-amber-800">{t('fanta_beta')}</span>
                                    </button>
                                </nav>
                            ) : null}

                            <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5 sm:gap-2 xl:ms-0">
                                {playerPresence ? (
                                    <div className={isPublicView
                                        ? "flex items-stretch rounded-xl border border-white/10 bg-white/10 text-white shadow-sm overflow-hidden"
                                        : "flex items-stretch rounded-[14px] border border-slate-200 bg-white text-slate-700 shadow-sm overflow-hidden"}>
                                        <button
                                            type="button"
                                            onClick={() => { void navigateToView('player_area'); }}
                                            onMouseEnter={() => primeViewChunk('player_area')}
                                            onFocus={() => primeViewChunk('player_area')}
                                            className={isPublicView
                                                ? "inline-flex items-center gap-2 px-2 py-2 sm:px-3 text-sm font-black hover:bg-white/15 transition focus:outline-none focus:bg-white/15 border-r border-white/10"
                                                : "inline-flex items-center gap-2 px-2 py-2 sm:px-3 text-sm font-black hover:bg-slate-50 transition focus:outline-none focus:bg-slate-50 border-r border-slate-200"}
                                            title={t('player_area')}
                                        >
                                            <UserRound className="w-4 h-4" aria-hidden />
                                            <span className="hidden max-w-[28vw] truncate sm:inline">{playerPresence.firstName || playerPresence.displayName || t('account_section')}</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={handleGlobalSignOut}
                                            title={t('logout') || 'Esci'}
                                            className={isPublicView
                                                ? "inline-flex items-center gap-2 px-2 py-2 sm:px-3 text-sm font-black text-red-100 hover:bg-red-500/20 hover:text-white transition focus:outline-none focus:bg-red-500/20"
                                                : "inline-flex items-center gap-2 px-2 py-2 sm:px-3 text-sm font-black text-red-600 hover:bg-red-50 hover:text-red-700 transition focus:outline-none focus:bg-red-50"}
                                        >
                                            <span className="hidden sm:inline">{t('logout') || 'Esci'}</span>
                                            <LogOut className="w-4 h-4 ml-1 sm:ml-0" aria-hidden />
                                        </button>
                                    </div>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => { void navigateToView('player_area'); }}
                                        onMouseEnter={() => primeViewChunk('player_area')}
                                        onFocus={() => primeViewChunk('player_area')}
                                        className={isPublicView
                                            ? "inline-flex items-center gap-2 px-2 py-2 sm:px-3 rounded-xl text-sm font-black border border-white/10 bg-white/10 text-white hover:bg-white/15 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/60"
                                            : "inline-flex items-center gap-2 px-2 py-2 sm:px-3 rounded-xl text-sm font-black border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/50"}
                                        title={t('player_area')}
                                    >
                                        <UserRound className="w-4 h-4" aria-hidden />
                                        <span className="max-w-[42vw] truncate">{t('player_area_sign_in')}</span>
                                    </button>
                                )}

                                {isToolsView ? (
                                    <button
                                        type="button"
                                        onClick={() => { void navigateToView('home'); }}
                                        onMouseEnter={() => primeViewChunk('home')}
                                        onFocus={() => primeViewChunk('home')}
                                        title={t('back_to_public')}
                                        className="inline-flex items-center gap-2 px-2 py-2 sm:px-3 rounded-xl text-sm font-black border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/50"
                                    >
                                        <HomeIcon className="w-4 h-4" aria-hidden />
                                        <span className="hidden sm:inline">{t('public_label')}</span>
                                    </button>
                                ) : null}

                                {view === 'admin' ? (
                                    <button
                                        type="button"
                                        onClick={openDataViews}
                                        title={t('open_views')}
                                        className="inline-flex items-center gap-2 px-2 py-2 sm:px-3 rounded-xl text-sm font-black border border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/50"
                                    >
                                        <BarChart3 className="w-4 h-4" aria-hidden />
                                        <span className="hidden sm:inline">{t('views')}</span>
                                    </button>
                                ) : null}

                                {isToolsView && hasDbIssue ? (
                                    <button
                                        type="button"
                                        onClick={openDbPersistence}
                                        title={dbIssueTitle}
                                        className="inline-flex items-center justify-center w-10 h-10 rounded-full border border-amber-200 bg-amber-50 text-amber-700 shadow-sm hover:bg-amber-100 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/50"
                                    >
                                        <TriangleAlert className="w-5 h-5" aria-hidden />
                                    </button>
                                ) : null}
<details
                                    ref={langMenuRef}
                                    className={isPublicView
                                        ? "relative bg-white/10 px-3 py-2 rounded-xl border border-white/10"
                                        : "relative bg-white px-3 py-1.5 rounded-full shadow-sm border border-slate-200"}
                                >
                                    <summary
                                        className={isPublicView
                                            ? "list-none flex items-center gap-2 cursor-pointer select-none text-sm font-black text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/60 rounded-lg"
                                            : "list-none flex items-center gap-2 cursor-pointer select-none text-sm font-bold text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/50 rounded-lg"}
                                    >
                                        <span
                                            className={isPublicView ? "text-base leading-none" : "text-base leading-none"}
                                            aria-hidden
                                            title={currentLang.label}
                                        >
                                            {currentLang.flag}
                                        </span>
                                        <span className={isPublicView ? "hidden lg:inline" : "hidden md:inline"}>{currentLang.label}</span>
                                        <ChevronDown className={isPublicView ? "w-4 h-4 text-white/70" : "w-4 h-4 text-slate-400"} aria-hidden />
                                    </summary>

                                    <div
                                        className={isPublicView
                                            ? "absolute right-0 mt-2 w-56 rounded-2xl border border-white/10 bg-slate-950 text-white shadow-2xl overflow-hidden"
                                            : "absolute right-0 mt-2 w-56 rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-xl overflow-hidden"}
                                    >
                                        <div className={isPublicView ? "px-3 pt-3 pb-2 text-[11px] font-black uppercase tracking-wide text-white/70" : "px-3 pt-3 pb-2 text-[11px] font-black uppercase tracking-wide text-slate-500"}>
                                            {t('language')}
                                        </div>
                                        <div className={isPublicView ? "p-1" : "p-1"}>
                                            {LANGUAGES.map(l => {
                                                const active = l.code === language;
                                                return (
                                                    <button
                                                        key={l.code}
                                                        type="button"
                                                        onClick={() => setLanguageAndClose(l.code as Language)}
                                                        onMouseEnter={() => primeLanguageDictionary(l.code as Language)}
                                                        onFocus={() => primeLanguageDictionary(l.code as Language)}
                                                        className={active
                                                            ? (isPublicView
                                                                ? "w-full flex items-center gap-3 px-3 py-2 rounded-xl bg-white/10 border border-white/10 font-black"
                                                                : "w-full flex items-center gap-3 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-black")
                                                            : (isPublicView
                                                                ? "w-full flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-white/5 font-bold"
                                                                : "w-full flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-slate-50 font-bold")}
                                                    >
                                                        <span className="text-lg" aria-hidden>{l.flag}</span>
                                                        <span className="min-w-0 whitespace-normal break-words text-left leading-tight">{l.label}</span>
                                                        {active ? <span className={isPublicView ? "ml-auto text-[10px] font-black uppercase text-white/70" : "ml-auto text-[10px] font-black uppercase text-slate-500"}>ON</span> : null}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </details>
                            </div>
                        </div>
                    </header>

                    <div className="mx-auto w-full min-w-0 max-w-7xl p-3 sm:p-4 md:p-6">
                        {/* Catch-all for views without their own boundary; key={view} clears the error when navigating. */}
                        <UiErrorBoundary
                            key={view}
                            title={t('error')}
                            onReset={view === 'home' ? undefined : () => { void navigateToView('home'); }}
                        >
                            {renderView()}
                        </UiErrorBoundary>

                        {/* Help Guide */}
                        {helpGuideReady ? (
                            <React.Suspense fallback={null}>
                                <HelpGuideLazy view={view} />
                            </React.Suspense>
                        ) : null}
                    </div>
                </div>
                {showMobileBottomNav ? (
                    <nav
                        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200/80 bg-white/95 px-2 pb-[calc(env(safe-area-inset-bottom)+0.4rem)] pt-2 shadow-[0_-18px_40px_-28px_rgba(15,23,42,0.8)] backdrop-blur md:hidden"
                        aria-label={t('public_nav')}
                    >
                        <div className="mx-auto flex max-w-lg items-center gap-1">
                            <button
                                type="button"
                                aria-current={view === 'home' ? 'page' : undefined}
                                onClick={() => { void navigateToView('home'); }}
                                onMouseEnter={() => primeViewChunk('home')}
                                onFocus={() => primeViewChunk('home')}
                                className={mobileBottomNavItemClass(view === 'home')}
                            >
                                <span className={mobileBottomNavIconClass(view === 'home')}><HomeIcon className="h-5 w-5" /></span>
                                <span className={`max-w-full break-words text-balance ${mobileBottomNavLabelClass(view === 'home')}`}>{t('dashboard')}</span>
                            </button>
                            <button
                                type="button"
                                aria-label={publicTournamentNavLabel}
                                aria-current={view === 'tournament' || view === 'tournament_detail' ? 'page' : undefined}
                                onClick={() => { void navigateToView('tournament'); }}
                                onMouseEnter={() => primeViewChunk('tournament')}
                                onFocus={() => primeViewChunk('tournament')}
                                className={mobileBottomNavItemClass(view === 'tournament' || view === 'tournament_detail')}
                            >
                                <span className={`relative ${mobileBottomNavIconClass(view === 'tournament' || view === 'tournament_detail')}`}><Swords className="h-5 w-5" />
                                    {publicLiveTournament && <span aria-hidden="true" className="absolute end-0 top-0 h-2.5 w-2.5 rounded-full bg-red-400 ring-2 ring-slate-950" />}
                                </span>
                                <span className={`max-w-full break-words text-balance ${mobileBottomNavLabelClass(view === 'tournament' || view === 'tournament_detail')}`}>{t('tournaments')}</span>
                            </button>
                            <button
                                type="button"
                                aria-label={t('historical')}
                                aria-current={view === 'leaderboard' ? 'page' : undefined}
                                onClick={() => { void navigateToView('leaderboard'); }}
                                onMouseEnter={() => primeViewChunk('leaderboard')}
                                onFocus={() => primeViewChunk('leaderboard')}
                                className={mobileBottomNavItemClass(view === 'leaderboard')}
                            >
                                <span className={mobileBottomNavIconClass(view === 'leaderboard')}><BarChart3 className="h-5 w-5" /></span>
                                <span className={`max-w-full break-words text-balance ${mobileBottomNavLabelClass(view === 'leaderboard')}`}>{t('historical_nav_short')}</span>
                            </button>
                            <button
                                type="button"
                                aria-current={view === 'hof' ? 'page' : undefined}
                                onClick={() => { void navigateToView('hof'); }}
                                onMouseEnter={() => primeViewChunk('hof')}
                                onFocus={() => primeViewChunk('hof')}
                                className={mobileBottomNavItemClass(view === 'hof')}
                            >
                                <span className={mobileBottomNavIconClass(view === 'hof')}><Trophy className="h-5 w-5" /></span>
                                <span className={`max-w-full break-words text-balance ${mobileBottomNavLabelClass(view === 'hof')}`}>{t('hof')}</span>
                            </button>
                            <button
                                type="button"
                                aria-label={t('fanta_brand')}
                                aria-current={view === 'fantabeerpong' ? 'page' : undefined}
                                onClick={() => { void navigateToView('fantabeerpong'); }}
                                onMouseEnter={() => primeViewChunk('fantabeerpong')}
                                onFocus={() => primeViewChunk('fantabeerpong')}
                                className={mobileBottomNavItemClass(view === 'fantabeerpong')}
                            >
                                <span className={mobileBottomNavIconClass(view === 'fantabeerpong')}><Shield className="h-5 w-5" /></span>
                                <span className={`max-w-full break-words text-balance ${mobileBottomNavLabelClass(view === 'fantabeerpong')}`}>{t('fanta_nav_short')}</span>
                            </button>
                            <button
                                type="button"
                                aria-label={t('player_area')}
                                aria-current={view === 'player_area' ? 'page' : undefined}
                                onClick={() => { void navigateToView('player_area'); }}
                                onMouseEnter={() => primeViewChunk('player_area')}
                                onFocus={() => primeViewChunk('player_area')}
                                className={mobileBottomNavItemClass(view === 'player_area')}
                            >
                                <span className={mobileBottomNavIconClass(view === 'player_area')}><UserRound className="h-5 w-5" /></span>
                                <span className={`max-w-full break-words text-balance ${mobileBottomNavLabelClass(view === 'player_area')}`}>{t('player_area_nav_short')}</span>
                            </button>
                        </div>
                    </nav>
                ) : null}

                {/* Sidebar Menu - Rendered at the end to ensure it stays on top of sticky elements */}
                <div style={drawerStyle} className={`fixed inset-y-0 start-0 bg-white shadow-2xl z-40 flex flex-col ${androidWebViewRuntime ? 'transition-[inset-inline-start] duration-200' : `w-64 transform transition-transform duration-300 ${menuOpen ? 'translate-x-0' : '-translate-x-full rtl:translate-x-full'}`}`}>
                    <div className="p-6 flex justify-between items-start border-b border-slate-100 flex-shrink-0">
                        <div className="min-w-0">
                            <PublicBrandStack tone="onLight" className="mb-2" />
                            <h2 className="font-black text-xl uppercase tracking-tighter text-slate-800">{t('menu')}</h2>
                        </div>
                        <button aria-label={t('close_menu')} onClick={() => setMenuOpen(false)} className="hover:bg-slate-100 p-2 rounded-full transition focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/50"><X className="w-6 h-6"/></button>
                    </div>
                    <nav className="p-3 space-y-1 overflow-y-auto flex-1 min-h-0">
                        <div className="px-2 pt-1 pb-1.5 text-[10px] font-black uppercase tracking-widest text-slate-400">{t('public_section')}</div>
                        <button
                            aria-current={view === 'home' ? 'page' : undefined}
                            onClick={() => { void navigateToView('home', { closeMenu: true }); }}
                            onMouseEnter={() => primeViewChunk('home')}
                            onFocus={() => primeViewChunk('home')}
                            className={menuItemClass(view === 'home')}
                        >
                            <HomeIcon className="w-4 h-4 text-slate-500" />
                            <span>{t('dashboard')}</span>
                        </button>
                        <button
                            aria-current={view === 'leaderboard' ? 'page' : undefined}
                            onClick={() => { void navigateToView('leaderboard', { closeMenu: true }); }}
                            onMouseEnter={() => primeViewChunk('leaderboard')}
                            onFocus={() => primeViewChunk('leaderboard')}
                            className={menuItemClass(view === 'leaderboard')}
                        >
                            <BarChart3 className="w-4 h-4 text-slate-500" />
                            <span>{t('historical')}</span>
                        </button>
                        <button
                            aria-current={view === 'hof' ? 'page' : undefined}
                            onClick={() => { void navigateToView('hof', { closeMenu: true }); }}
                            onMouseEnter={() => primeViewChunk('hof')}
                            onFocus={() => primeViewChunk('hof')}
                            className={menuItemClass(view === 'hof')}
                        >
                            <Trophy className="w-4 h-4 text-slate-500" />
                            <span>{t('hof')}</span>
                        </button>
                        <button
                            aria-current={view === 'tournament' ? 'page' : undefined}
                            onClick={() => { void navigateToView('tournament', { closeMenu: true }); }}
                            onMouseEnter={() => primeViewChunk('tournament')}
                            onFocus={() => primeViewChunk('tournament')}
                            className={menuItemClass(view === 'tournament')}
                        >
                            <Swords className="w-4 h-4 text-slate-500" />
                            <span>{t('tournaments')}</span>
                        </button>

                        <hr className="border-slate-100 my-2" />

                        <div className="px-2 pt-0 pb-1.5 text-[10px] font-black uppercase tracking-widest text-slate-400">{t('account_section')}</div>
                        <button
                            aria-current={view === 'player_area' ? 'page' : undefined}
                            onClick={() => { void navigateToView('player_area', { closeMenu: true }); }}
                            onMouseEnter={() => primeViewChunk('player_area')}
                            onFocus={() => primeViewChunk('player_area')}
                            className={menuItemClass(view === 'player_area')}
                        >
                            <UserRound className="w-4 h-4 text-slate-500" />
                            <span>{t('player_area')}</span>
                        </button>
                        <button
                            aria-current={view === 'fantabeerpong' ? 'page' : undefined}
                            onClick={() => { void navigateToView('fantabeerpong', { closeMenu: true }); }}
                            onMouseEnter={() => primeViewChunk('fantabeerpong')}
                            onFocus={() => primeViewChunk('fantabeerpong')}
                            className={menuItemClass(view === 'fantabeerpong')}
                        >
                            <Shield className="w-4 h-4 text-slate-500" />
                            <span>{t('fanta_brand')}</span>
                            <span className="ms-auto rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[9px] font-black uppercase tracking-wide text-amber-700">{t('fanta_beta')}</span>
                        </button>

                        <hr className="border-slate-100 my-2" />

                        <div className="px-2 pt-0 pb-1.5 text-[10px] font-black uppercase tracking-widest text-slate-400">{t('tools_section')}</div>

                        <button
                            aria-current={view === 'referees_area' ? 'page' : undefined}
                            onClick={() => { void navigateToView('referees_area', { closeMenu: true }); }}
                            onMouseEnter={() => primeViewChunk('referees_area')}
                            onFocus={() => primeViewChunk('referees_area')}
                            className={menuItemClass(view === 'referees_area')}
                        >
                            <Gavel className="w-4 h-4 text-slate-500" />
                            <span>{t('referees_area')}</span>
                        </button>
                        <button
                            aria-current={view === 'admin' ? 'page' : undefined}
                            onClick={() => { void navigateToView('admin', { closeMenu: true }); }}
                            onMouseEnter={() => primeViewChunk('admin')}
                            onFocus={() => primeViewChunk('admin')}
                            className={menuItemClass(view === 'admin')}
                        >
                            <Settings className="w-4 h-4 text-slate-500" />
                            <span>{t('admin')}</span>
                        </button>
                    </nav>
                </div>
                {/* Overlay for menu - Rendered at the end for backdrop-blur to work on everything behind it */}
                {menuOpen && <div className={`fixed inset-0 z-30 transition-all duration-300 ${androidWebViewRuntime ? 'bg-slate-950/55' : 'flbp-backdrop-blur bg-black/40 backdrop-blur-md'}`} onClick={() => setMenuOpen(false)}></div>}
            </div>
            </TranslationDictionariesContext.Provider>
        </LanguageContext.Provider>
    );
};

export default App;
