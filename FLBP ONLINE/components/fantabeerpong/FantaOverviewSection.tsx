import React from 'react';
import { useTranslation } from '../../App';
import { ArrowRight, BarChart3, Clock3, History, Shield, Trophy, Users, Loader2 } from 'lucide-react';
import { fetchFantaConfig, fetchFantaStandings, fetchFantaPlayerStandings, fetchUserFantaTeam, fetchFantaArchivedEditions, invalidateFantaConfigCache } from '../../services/fantabeerpong/fantaSupabaseService';
import { FANTA_APP_CHANGE_EVENT, PLAYER_APP_CHANGE_EVENT } from '../../services/playerAppService';
import type { FantaOverviewQuickAction, FantaConfig, FantaArchivedEdition } from '../../services/fantabeerpong/types';
import { FantaQuickHelp } from './FantaQuickHelp';
import { MetricCard, panelClass } from './_shared';

interface Props {
  accountId?: string;
  onOpenMyTeam: () => void;
  onOpenStandings: () => void;
  onOpenPlayers: () => void;
  onOpenRules: () => void;
  onOpenHistory: () => void;
  onOpenTeamBuilder: () => void;
}

const iconMap: Record<string, React.ComponentType<{ className?: string }>> = {
  my_team: Shield,
  general_standings: BarChart3,
  players_standings: Users,
  rules: Shield,
  history: History,
  team_builder: Shield,
};

export const FantaOverviewSection: React.FC<Props> = ({
  accountId, onOpenMyTeam, onOpenStandings, onOpenPlayers, onOpenRules, onOpenHistory, onOpenTeamBuilder,
}) => {
  const { t } = useTranslation();
  const [config, setConfig] = React.useState<FantaConfig | null>(null);
  const [standings, setStandings] = React.useState<any[]>([]);
  const [players, setPlayers] = React.useState<any[]>([]);
  const [userTeam, setUserTeam] = React.useState<any>(null);
  const [archivedEditions, setArchivedEditions] = React.useState<FantaArchivedEdition[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [refreshKey, setRefreshKey] = React.useState(0);

  React.useEffect(() => {
    const refresh = () => {
      invalidateFantaConfigCache();
      setRefreshKey((current) => current + 1);
    };
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('storage', refresh);
    window.addEventListener(PLAYER_APP_CHANGE_EVENT, refresh as EventListener);
    window.addEventListener(FANTA_APP_CHANGE_EVENT, refresh as EventListener);
    window.addEventListener('flbp:live-state-committed', refresh as EventListener);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.removeEventListener('storage', refresh);
      window.removeEventListener(PLAYER_APP_CHANGE_EVENT, refresh as EventListener);
      window.removeEventListener(FANTA_APP_CHANGE_EVENT, refresh as EventListener);
      window.removeEventListener('flbp:live-state-committed', refresh as EventListener);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, []);

  const resolveAction = (target: string) => {
    if (target === 'my_team') return onOpenMyTeam;
    if (target === 'general_standings') return onOpenStandings;
    if (target === 'players_standings') return onOpenPlayers;
    if (target === 'rules') return onOpenRules;
    if (target === 'history') return onOpenHistory;
    return onOpenTeamBuilder;
  };

  React.useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const cfg = await fetchFantaConfig({ force: refreshKey > 0 });
        if (cancelled) return;
        setConfig(cfg);

        const hasPlayableTournament = Boolean(cfg?.activeTournamentId && !cfg?.activeTournamentResultsOnly);
        const shouldLoadFantaScores = hasPlayableTournament;
        const [stds, team] = await Promise.all([
          shouldLoadFantaScores ? fetchFantaStandings() : Promise.resolve([]),
          hasPlayableTournament && accountId ? fetchUserFantaTeam(accountId) : Promise.resolve(null),
        ]);
        if (cancelled) return;
        setStandings(stds || []);
        setUserTeam(team);
        setPlayers([]);
        setLoading(false);

        const [plyrs, archived] = await Promise.all([
          shouldLoadFantaScores ? fetchFantaPlayerStandings() : Promise.resolve([]),
          fetchFantaArchivedEditions(),
        ]);
        if (cancelled) return;
        setPlayers(plyrs || []);
        setArchivedEditions(archived || []);
      } catch (err) {
        if (!cancelled) console.error('Error loading fanta overview:', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [accountId, refreshKey]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-40">
        <Loader2 className="h-10 w-10 animate-spin text-beer-500" />
        <p className="mt-4 font-black uppercase tracking-widest text-slate-500 text-sm">{t('fanta_loading_overview')}</p>
      </div>
    );
  }

  // Aggregate metrics
  const uniqueTeamsCount = new Set(standings.map(s => s.team_id)).size;
  const totalPoints = standings.reduce((acc, s) => acc + (s.total_points || 0), 0);

  const teamMap: Record<string, { rank: number; name: string; points: number; isMine: boolean }> = {};
  standings.forEach(s => {
    if (!teamMap[s.team_id]) {
      teamMap[s.team_id] = { rank: 0, name: s.team_name, points: 0, isMine: !!accountId && s.user_id === accountId };
    }
    teamMap[s.team_id].points = s.total_points || 0;
  });
  const sortedTeams = Object.values(teamMap).sort((a,b) => b.points - a.points);
  const topTeams = sortedTeams.slice(0, 3).map((t, idx) => ({ ...t, rank: idx + 1 }));

  // Top players
  const topPlayers = [...players].sort((a,b) => (b.total_points || 0) - (a.total_points || 0)).slice(0, 3);
  const hasActiveTournament = Boolean(config?.activeTournamentId);
  const fantaDisabled = config?.fantaEnabled === false || config?.lockReason === 'fanta_disabled';
  const resultsOnlyTournament = Boolean(config?.activeTournamentResultsOnly);
  const isPreTournament = Boolean(config?.isPreTournament);
  const hasFantaTournament = !fantaDisabled && hasActiveTournament && !resultsOnlyTournament;
  const registrationOpen = hasFantaTournament && Boolean(config?.registrationOpen);
  // With the market closed the builder only says "Not active": send the user
  // to their roster, or to the standings when they have no team. While the
  // market is open, guests are sent to sign in (onOpenTeamBuilder does that).
  const teamAction = !hasFantaTournament ? onOpenHistory : registrationOpen ? onOpenTeamBuilder : userTeam ? onOpenMyTeam : onOpenStandings;
  const teamActionLabel = !hasFantaTournament
    ? t('fanta_view_archive')
    : registrationOpen
      ? (!accountId ? t('fanta_access_now') : userTeam ? t('fanta_edit_team') : t('fanta_create_team'))
      : userTeam ? t('fanta_shell_my_team') : t('fanta_shell_standings');
  const statusLabel = fantaDisabled
    ? 'Fanta disattivato'
    : !hasActiveTournament
    ? t('fanta_no_live_tournament')
    : resultsOnlyTournament
      ? t('fanta_live_results_only_tournament')
    : isPreTournament
      ? 'Pretorneo'
    : registrationOpen
      ? t('fanta_registration_open')
      : t('fanta_tournament_running');
  const statusDescription = fantaDisabled
    ? 'Gli organizzatori non hanno attivato il FantaBeerpong per questa fase.'
    : !hasActiveTournament
    ? t('fanta_waiting_desc')
    : resultsOnlyTournament
      ? t('fanta_results_only_desc')
    : isPreTournament
      ? 'Puoi costruire la squadra Fanta con i giocatori già inseriti in Area Admin. Il nome diventerà quello del torneo quando verrà generato il tabellone.'
    : registrationOpen
      ? t('fanta_create_before_start')
      : t('fanta_market_closed_desc');

  const quickActions: FantaOverviewQuickAction[] = [
    { id: 'qa1', title: t('fanta_shell_my_team'), description: t('fanta_shell_my_team_helper'), target: 'my_team' },
    { id: 'qa2', title: t('fanta_shell_standings'), description: t('fanta_shell_standings_helper'), target: 'general_standings' },
    { id: 'qa3', title: t('fanta_shell_players'), description: t('fanta_shell_players_helper'), target: 'players_standings' },
    { id: 'qa4', title: t('fanta_shell_history'), description: t('fanta_shell_history_helper'), target: 'history' },
  ];

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="rounded-[26px] border border-slate-200 bg-gradient-to-r from-slate-50 to-white p-5 shadow-sm md:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-100 bg-emerald-50 px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-emerald-700">
              <Clock3 className="h-3.5 w-3.5" />
              {statusLabel}
            </div>
            <div className="mt-3 text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">FantaBeerpong</div>
            <div className="mt-1 text-lg font-black tracking-tight text-slate-800">{fantaDisabled ? 'Modulo non attivo' : hasActiveTournament ? config?.activeTournamentName || t('fanta_live_edition') : t('fanta_waiting_next_tournament')}</div>
            <div className="mt-2 text-sm font-semibold leading-6 text-slate-600">
              {statusDescription}
            </div>
          </div>
          <button type="button" onClick={teamAction} className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-beer-500 px-5 py-3 text-sm font-black uppercase tracking-wide text-slate-950 shadow-sm transition hover:bg-beer-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/60 focus-visible:ring-offset-2">
            <Shield className="h-4 w-4" />
            {teamActionLabel}
          </button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label={t('fanta_registered_teams')} value={uniqueTeamsCount.toString()} hint={t('fanta_total_fanta_teams')} />
        <MetricCard label={t('fanta_total_points_metric')} value={totalPoints.toString()} hint={t('fanta_points_gen_desc')} />
        <MetricCard label={t('fanta_market_metric')} value={!hasFantaTournament ? t('fanta_not_active') : registrationOpen ? t('fanta_open') : t('fanta_closed')} hint={isPreTournament ? 'Fase Pretorneo' : !hasActiveTournament ? t('fanta_no_live_tournament') : resultsOnlyTournament ? t('fanta_live_results_only_tournament') : registrationOpen ? t('fanta_roster') : t('admin_sync_ok')} />
        <MetricCard label={t('fanta_prizes_metric')} value="TOP 3" hint={t('fanta_prizes_desc')} />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(320px,0.9fr)]">
        <div className="space-y-5">
          <div className={panelClass}>
            <div className="text-xl font-black tracking-tight text-slate-950">{t('fanta_team_state')}</div>
            <div className="mt-1 text-sm font-semibold text-slate-600">
              {!hasActiveTournament ? t('fanta_waiting_desc') : resultsOnlyTournament ? t('fanta_results_only_desc') : !accountId ? t('fanta_login_required_desc') : isPreTournament && !userTeam ? t('fanta_create_before_start') : userTeam ? t('fanta_roster_ready') : t('fanta_no_team_created')}
            </div>
            {accountId && userTeam ? (
              <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3"><div className="text-[11px] font-black uppercase tracking-wide text-slate-500">{t('fanta_shell_my_team_short')}</div><div className="mt-1 text-base font-black text-slate-950 truncate">{userTeam.team.name}</div></div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3"><div className="text-[11px] font-black uppercase tracking-wide text-slate-500">{t('fanta_shell_players_short')}</div><div className="mt-1 text-base font-black text-slate-950">{userTeam.roster.length}/4</div></div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3"><div className="text-[11px] font-black uppercase tracking-wide text-slate-500">{t('fanta_captain')}</div><div className="mt-1 text-base font-black text-slate-950 truncate">{userTeam.roster.find((r: any) => r.role === 'captain')?.player_name || '-'}</div></div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3"><div className="text-[11px] font-black uppercase tracking-wide text-slate-500">{t('fanta_defenders')}</div><div className="mt-1 text-base font-black text-slate-950">{userTeam.roster.filter((r: any) => r.role === 'defender').length}/2</div></div>
              </div>
            ) : (
              <div className="mt-4">
                <button type="button" onClick={teamAction} className="w-full rounded-2xl border-2 border-dashed border-slate-200 p-8 text-center transition hover:border-beer-300 hover:bg-slate-50">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400"><Shield className="h-6 w-6" /></div>
                  <div className="mt-3 text-sm font-black text-slate-900 uppercase tracking-wide">{!hasFantaTournament ? t('fanta_go_to_history') : registrationOpen ? (accountId ? t('fanta_click_to_start') : t('fanta_access_now')) : teamActionLabel}</div>
                </button>
              </div>
            )}
          </div>

          <div className={panelClass}>
            <div className="text-xl font-black tracking-tight text-slate-950">{t('fanta_quick_access')}</div>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {quickActions.map((action) => {
                const Icon = iconMap[action.target];
                return (
                  <button key={action.id} type="button" onClick={resolveAction(action.target)} className="group rounded-[22px] border border-slate-200 bg-slate-50 px-4 py-4 text-left shadow-sm transition hover:bg-white hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/60 focus-visible:ring-offset-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-slate-700 shadow-sm ring-1 ring-inset ring-slate-100"><Icon className="h-4 w-4" /></div>
                      <ArrowRight className="h-4 w-4 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-slate-500" />
                    </div>
                    <div className="mt-4 text-base font-black tracking-tight text-slate-950">{action.title}</div>
                    <div className="mt-2 text-sm font-semibold leading-6 text-slate-600">{action.description}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="space-y-5">
          <div className={panelClass}>
            <div className="text-xl font-black tracking-tight text-slate-950">{t('fanta_standings_preview')}</div>
            <div className="mt-4 space-y-3">
              {topTeams.map((row) => (
                <button key={row.name} type="button" onClick={onOpenStandings} className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left ${row.isMine ? 'border-beer-200 bg-beer-50/60' : 'border-slate-200 bg-white'}`}>
                  <div><div className="text-sm font-black text-slate-950">#{row.rank} · {row.name}</div><div className="text-xs font-bold text-slate-500">{row.isMine ? t('fanta_your_team') : t('fanta_running')}</div></div>
                  <div className="text-lg font-black text-slate-950">{row.points}</div>
                </button>
              ))}
              {topTeams.length === 0 && <div className="py-4 text-center text-xs font-bold text-slate-400 italic">{t('fanta_no_scores_yet')}</div>}
            </div>
          </div>

          <div className={panelClass}>
            <div className="text-xl font-black tracking-tight text-slate-950">{t('fanta_top_players_live')}</div>
            <div className="mt-4 space-y-3">
              {topPlayers.map((row) => (
                <button key={row.player_key} type="button" onClick={onOpenPlayers} className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-left transition hover:bg-white hover:shadow-md">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1"><div className="truncate text-sm font-black text-slate-950">{row.player_name}</div><div className="truncate text-xs font-bold text-slate-500">{row.real_team_name}</div></div>
                    <div className="text-lg font-black text-slate-950">{row.total_points || 0}</div>
                  </div>
                </button>
              ))}
              {topPlayers.length === 0 && <div className="py-4 text-center text-xs font-bold text-slate-400 italic">{t('fanta_no_players_data')}</div>}
            </div>
          </div>

          {archivedEditions.length > 0 && (
            <div className={panelClass}>
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <History className="h-5 w-5 text-amber-500" />
                  <div className="text-xl font-black tracking-tight text-slate-950">{t('fanta_history_last_champ')}</div>
                </div>
                <button type="button" onClick={onOpenHistory} className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-black uppercase tracking-wide text-slate-700 transition hover:bg-slate-50">
                  {t('fanta_view_archive')} <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <button type="button" onClick={onOpenHistory} className="mt-4 w-full rounded-[22px] border border-amber-200 bg-amber-50/50 px-4 py-4 text-left transition hover:bg-amber-50">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-black uppercase tracking-wider text-amber-700">{archivedEditions[0].dateLabel}</div>
                    <div className="mt-1 truncate text-sm font-black text-slate-950">{archivedEditions[0].tournamentName}</div>
                    <div className="mt-1 flex items-center gap-1 text-xs font-bold text-slate-600"><Trophy className="h-3.5 w-3.5 text-amber-500" /><span className="truncate">{archivedEditions[0].winnerTeamName}</span></div>
                  </div>
                  <div className="shrink-0 rounded-xl border border-amber-200 bg-white px-3 py-2 text-center shadow-sm">
                    <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">{t('fanta_points_label')}</div>
                    <div className="mt-0.5 text-xl font-black text-slate-950">{archivedEditions[0].winnerPoints}</div>
                  </div>
                </div>
              </button>
            </div>
          )}
        </div>
      </div>

      <FantaQuickHelp topics={['roles', 'scoring', 'bonus_scia', 'replacements']} onOpenRules={onOpenRules} compact title={t('fanta_quick_help_overview')} />
    </div>
  );
};
