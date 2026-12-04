import React from 'react';
import { useTranslation } from '../../App';
import { AlertCircle, ArrowRight, CheckCircle2, Shield, Star, Users, Wind, Target, Zap, Trophy, History, Loader2, LogIn } from 'lucide-react';
import { fantaRealPlayerKey, fetchFantaConfig, fetchFantaStandings, fetchFantaTeamDetail, fetchUserFantaTeam, invalidateFantaConfigCache } from '../../services/fantabeerpong/fantaSupabaseService';
import { FANTA_APP_CHANGE_EVENT, PLAYER_APP_CHANGE_EVENT, readPlayerPresenceSnapshot } from '../../services/playerAppService';
import { loadState } from '../../services/storageService';
import { getPlayerKeyLabel } from '../../services/playerIdentity';
import type { FantaMyTeamPlayer, FantaRosterRole, FantaMyTeam } from '../../services/fantabeerpong/types';
import { FantaQuickHelp } from './FantaQuickHelp';
import { MetricCard, panelClass } from './_shared';

interface Props {
  onOpenStandings: () => void;
  onOpenPlayers: () => void;
  onOpenRules: () => void;
  onOpenPlayerDetail?: (playerId: string) => void;
  onOpenTeamBuilder?: () => void;
}

export const FantaMyTeamSection: React.FC<Props> = ({ onOpenStandings, onOpenPlayers, onOpenRules, onOpenPlayerDetail, onOpenTeamBuilder }) => {
  const { t } = useTranslation();
  const tWithVars = (key: string, values: Record<string, string | number>) =>
    Object.entries(values).reduce(
      (label, [name, value]) => label.split(`{${name}}`).join(String(value)),
      t(key)
    );

  const roleMeta: Record<FantaRosterRole, { label: string; className: string; Icon: React.ComponentType<{ className?: string }> }> = {
    captain:  { label: t('fanta_role_captain'), className: 'border-amber-200 bg-amber-50 text-amber-800', Icon: Star },
    defender: { label: t('fanta_role_defender'), className: 'border-sky-200 bg-sky-50 text-sky-800', Icon: Wind },
    starter:  { label: t('fanta_role_starter'), className: 'border-slate-200 bg-slate-100 text-slate-700', Icon: Users },
  };

  const statusBadgeClass = (status: FantaMyTeamPlayer['status']) =>
    status === 'eliminated' ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700';
  const statusLabel = (status: FantaMyTeamPlayer['status']) => status === 'eliminated' ? t('fanta_status_eliminated') : t('fanta_status_live');
  const [data, setData] = React.useState<FantaMyTeam | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [session, setSession] = React.useState(readPlayerPresenceSnapshot());
  const [refreshKey, setRefreshKey] = React.useState(0);
  // The roster can be changed only while the market is open.
  const [marketOpen, setMarketOpen] = React.useState(false);

  React.useEffect(() => {
    const refresh = () => {
      invalidateFantaConfigCache();
      setSession(readPlayerPresenceSnapshot());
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

  React.useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!session?.accountId) {
        setData(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const [result, config] = await Promise.all([
          fetchUserFantaTeam(session.accountId),
          fetchFantaConfig().catch(() => null),
        ]);
        if (cancelled) return;
        setMarketOpen(Boolean(config?.registrationOpen));
        if (!result) {
          setData(null);
          return;
        }

        const [liveStats, standings] = await Promise.all([
          fetchFantaTeamDetail(result.team.id),
          fetchFantaStandings(),
        ]);
        if (cancelled) return;
        const appState = loadState();
          
          let totalGoalPoints = 0, totalBlowPoints = 0, totalWinPoints = 0, totalAwardPoints = 0, totalBonusScia = 0, totalFantasyPoints = 0;
          
          const players = result.roster.map(r => {
             const stat = liveStats.find((s: any) => s.player_id === r.player_id) || {};
             const label = getPlayerKeyLabel(r.player_id);
             
             let realTeamName = stat.real_team_name || r.real_team_name || 'In gara';
             for (const t of appState.teams || []) {
                if (!stat.real_team_name && (t.player1 === label.name || t.player2 === label.name)) {
                   realTeamName = t.name;
                   break;
                }
             }

             const goals = stat.raw_goals || 0;
             const blows = stat.raw_blows || 0;
             const wins = stat.raw_wins || 0;
             const awardBonus = stat.points_from_awards || 0;
             const bonusScia = stat.bonus_scia || 0;
             const fp = stat.total_points || 0;
             
             totalGoalPoints += stat.points_from_goals || goals;
             totalBlowPoints += stat.points_from_blows || blows * 2;
             totalWinPoints += stat.points_from_wins || wins * 7;
             totalAwardPoints += awardBonus;
             totalBonusScia += bonusScia;
             totalFantasyPoints += fp;

             return {
                id: fantaRealPlayerKey(r.player_id, stat.real_team_id || r.real_team_id),
                playerName: stat.player_name || r.player_name || label.name,
                realTeamName,
                role: r.role as FantaRosterRole,
                status: stat.status || 'waiting',
                note: stat.status === 'eliminated' && stat.eliminated_by_team_name
                  ? tWithVars('fanta_eliminated_by', { name: stat.eliminated_by_team_name })
                  : t('fanta_sync_note'),
                goals,
                blows,
                wins,
                awardBonus,
                bonusScia,
                fantasyPoints: fp
             };
          });

          const rank = standings.findIndex((row) => row.team_id === result.team.id) + 1;
          const teamsToFollow = liveStats
            .filter((row: any) => row.status === 'eliminated' && row.eliminated_by_team_name)
            .map((row: any) => ({
              id: `${row.player_id}-${row.eliminated_by_team_id || row.eliminated_by_team_name}`,
              teamName: row.eliminated_by_team_name,
              followingFor: row.player_name || getPlayerKeyLabel(row.player_id).name,
            }));

          const mapped: FantaMyTeam = {
            id: result.team.id,
            teamName: result.team.name,
            editionLabel: config?.isPreTournament ? config.activeTournamentName || 'Pretorneo' : t('fanta_live_edition'),
            buildStatus: 'ready',
            buildStatusLabel: t('fanta_confermed'),
            lockLabel: t('fanta_roster_live'),
            lockHint: t('fanta_sync_supabase'),
            summary: {
              selectedPlayers: players.length,
              currentRankLabel: rank > 0 ? `#${rank}` : '-',
              captainName: players.find(p => p.role === 'captain')?.playerName || 'N/A',
              defendersCount: players.filter(p => p.role === 'defender').length,
              totalPoints: totalFantasyPoints
            },
            pointsBreakdown: { goals: totalGoalPoints, blows: totalBlowPoints, wins: totalWinPoints, awardBonus: totalAwardPoints, bonusScia: totalBonusScia },
            players,
            teamsToFollow,
            constraints: [
              { id: 'players', label: tWithVars('fanta_players_count', { count: 4 }), satisfied: players.length === 4, helper: tWithVars('fanta_players_count', { count: players.length }) },
              { id: 'captain', label: t('fanta_role_captain'), satisfied: players.filter(p => p.role === 'captain').length === 1, helper: players.find(p => p.role === 'captain')?.playerName || t('fanta_role_captain') },
              { id: 'defenders', label: t('fanta_defenders'), satisfied: players.filter(p => p.role === 'defender').length === 2, helper: tWithVars('fanta_players_count', { count: players.filter(p => p.role === 'defender').length }) },
            ],
            notes: [t('fanta_sync_note')]
          };
        setData(mapped);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [session?.accountId, refreshKey]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-20">
        <Loader2 className="h-10 w-10 animate-spin text-beer-500" />
        <p className="mt-4 font-black uppercase tracking-widest text-slate-500">{t('fanta_loading_overview')}</p>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="flex flex-col items-center justify-center py-20 bg-white rounded-[40px] border border-slate-200 border-dashed text-center px-6">
        <div className="h-16 w-16 bg-slate-100 rounded-full flex items-center justify-center mb-6">
          <LogIn className="h-8 w-8 text-slate-400" />
        </div>
        <h3 className="text-2xl font-black text-slate-900">{t('fanta_login_required_title')}</h3>
        <p className="mt-2 text-slate-600 max-w-sm font-semibold">{t('fanta_login_required_desc')}</p>
        <button type="button" onClick={() => (window as any).flbpOpenPlayerArea?.()} className="mt-6 inline-flex items-center justify-center gap-2 rounded-2xl bg-slate-900 px-8 py-4 text-sm font-black uppercase tracking-widest text-white shadow-xl transition hover:bg-slate-800">{t('fanta_access_now')}</button>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex flex-col items-center justify-center py-20 bg-white rounded-[40px] border border-slate-200 border-dashed text-center px-6">
        <div className="h-16 w-16 bg-beer-50 rounded-full flex items-center justify-center mb-6">
          <Shield className="h-8 w-8 text-beer-500" />
        </div>
        <h3 className="text-2xl font-black text-slate-900">{t('fanta_no_team_found')}</h3>
        <p className="mt-2 text-slate-600 max-w-sm font-semibold">{t('fanta_no_team_found_desc')}</p>
        {onOpenTeamBuilder && marketOpen && <button type="button" onClick={onOpenTeamBuilder} className="mt-6 inline-flex items-center justify-center gap-2 rounded-2xl bg-beer-500 px-8 py-4 text-sm font-black uppercase tracking-widest text-slate-950 shadow-xl transition hover:bg-beer-600">{t('fanta_create_team')}</button>}
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="rounded-[24px] border border-slate-200 bg-gradient-to-r from-slate-50 to-white p-4 shadow-sm md:rounded-[30px] md:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-beer-100 bg-beer-50 px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-beer-700">
              <Shield className="h-3.5 w-3.5" />
              {data.editionLabel}
            </div>
            <div className="mt-3 truncate text-2xl font-black tracking-tight text-slate-950 sm:text-3xl md:mt-4 md:text-4xl">{data.teamName}</div>
            <div className="mt-2 text-sm font-semibold leading-6 text-slate-600">{data.lockHint}</div>
          </div>
          {onOpenTeamBuilder && marketOpen && <button type="button" onClick={onOpenTeamBuilder} className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-beer-500 px-6 py-3 text-sm font-black uppercase tracking-widest text-slate-950 shadow-md transition hover:bg-beer-600 focus:outline-none focus:ring-2 focus:ring-beer-500/40 lg:w-auto">{t('fanta_edit_team')}</button>}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label={t('fanta_ranking_metric')} value={data.summary.currentRankLabel} hint={t('fanta_ranking_hint')} />
        <MetricCard label={t('fanta_captain')} value={data.summary.captainName} hint={t('fanta_captain_hint')} />
        <MetricCard label={t('fanta_defenders')} value={`${data.summary.defendersCount}/2`} hint={t('fanta_defenders_hint')} />
        <MetricCard label={t('fanta_total_points_metric')} value={String(data.summary.totalPoints || 0)} hint={t('fanta_total_points_hint')} />
      </div>

      <div className={panelClass}>
        <div className="text-xl font-black tracking-tight text-slate-950">{t('fanta_team_state')}</div>
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-2">
          <div className="rounded-2xl border border-emerald-100 bg-emerald-50/40 p-4">
            <div className="text-[10px] font-black uppercase tracking-wider text-emerald-700">{t('fanta_status_live')}</div>
            <div className="mt-1 text-2xl font-black text-slate-950">{data.players.filter((p) => p.status !== 'eliminated').length}</div>
          </div>
          <div className="rounded-2xl border border-rose-100 bg-rose-50/40 p-4">
            <div className="text-[10px] font-black uppercase tracking-wider text-rose-700">{t('fanta_status_eliminated')}</div>
            <div className="mt-1 text-2xl font-black text-slate-950">{data.players.filter((p) => p.status === 'eliminated').length}</div>
          </div>
        </div>
        {data.constraints.length > 0 && (
          <div className="mt-4 grid gap-2 md:grid-cols-3">
            {data.constraints.map((constraint) => (
              <div key={constraint.id} className={`flex items-start gap-2 rounded-2xl border px-3 py-2.5 ${constraint.satisfied ? 'border-emerald-100 bg-emerald-50/30' : 'border-amber-100 bg-amber-50/30'}`}>
                <CheckCircle2 className={`mt-0.5 h-4 w-4 shrink-0 ${constraint.satisfied ? 'text-emerald-600' : 'text-amber-500'}`} />
                <div className="min-w-0">
                  <div className={`text-xs font-black uppercase tracking-wide ${constraint.satisfied ? 'text-emerald-800' : 'text-amber-800'}`}>{constraint.label}</div>
                  <div className="mt-0.5 text-xs font-bold text-slate-500 truncate">{constraint.helper}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className={panelClass}>
        <div className="text-xl font-black tracking-tight text-slate-950">{t('fanta_points_breakdown')}</div>
        <div className="mt-6 grid grid-cols-2 gap-4 md:grid-cols-5">
          <div className="rounded-2xl border border-slate-100 bg-slate-50/50 p-4">
            <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-slate-500"><Target className="h-3 w-3" />{t('fanta_goals')}</div>
            <div className="mt-1 text-2xl font-black text-slate-950">{data.pointsBreakdown.goals}</div>
            <div className="text-[10px] font-bold text-slate-400">{t('fanta_points_cad')}</div>
          </div>
          <div className="rounded-2xl border border-slate-100 bg-slate-50/50 p-4">
            <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-slate-500"><Wind className="h-3 w-3" />{t('fanta_blows')}</div>
            <div className="mt-1 text-2xl font-black text-slate-950">{data.pointsBreakdown.blows}</div>
            <div className="text-[10px] font-bold text-slate-400">{t('fanta_points_cad')}</div>
          </div>
          <div className="rounded-2xl border border-slate-100 bg-slate-50/50 p-4">
            <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-slate-500"><Trophy className="h-3 w-3" />{t('fanta_wins')}</div>
            <div className="mt-1 text-2xl font-black text-slate-950">{data.pointsBreakdown.wins}</div>
            <div className="text-[10px] font-bold text-slate-400">{t('fanta_points_cad')}</div>
          </div>
          <div className="rounded-2xl border border-amber-100 bg-amber-50/40 p-4">
            <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-amber-700"><Star className="h-3 w-3" />{t('fanta_final_awards')}</div>
            <div className="mt-1 text-2xl font-black text-amber-800">{data.pointsBreakdown.awardBonus}</div>
            <div className="text-[10px] font-bold text-amber-600">{t('fanta_final_awards_desc')}</div>
          </div>
          <div className="rounded-2xl border border-indigo-100 bg-indigo-50/30 p-4">
            <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-indigo-600"><Zap className="h-3 w-3" />{t('fanta_bonus_scia')}</div>
            <div className="mt-1 text-2xl font-black text-indigo-700">{data.pointsBreakdown.bonusScia}</div>
            <div className="text-[10px] font-bold text-indigo-400">{t('fanta_bonus_scia_desc')}</div>
          </div>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <div className={panelClass}>
            <div className="flex items-center justify-between gap-3">
              <div className="text-xl font-black tracking-tight text-slate-950">{t('fanta_roster_fanta')}</div>
              <div className="text-xs font-black uppercase tracking-widest text-slate-500">{tWithVars('fanta_players_count', { count: data.players.length })}</div>
            </div>

            <div className="mt-6 space-y-4">
              {data.players.map((player) => {
                const role = roleMeta[player.role];
                const RoleIcon = role.Icon;
                return (
                  <button key={player.id} type="button" onClick={() => onOpenPlayerDetail?.(player.id)} className="group w-full rounded-[26px] border border-slate-200 bg-slate-50 p-1 text-left transition hover:border-slate-300 hover:bg-white hover:shadow-xl">
                    <div className="flex flex-col gap-4 p-5 md:flex-row md:items-center">
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="text-lg font-black tracking-tight text-slate-950 group-hover:text-beer-700 transition-colors">{player.playerName}</div>
                          <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wide ${role.className}`}><RoleIcon className="h-3 w-3" />{role.label}</span>
                          <span className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wide ${statusBadgeClass(player.status)}`}>{statusLabel(player.status)}</span>
                        </div>
                        <div className="mt-0.5 text-sm font-bold text-slate-500 uppercase tracking-tight">{player.realTeamName}</div>
                        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2">
                          <div className="flex items-center gap-1.5"><Target className="h-3.5 w-3.5 text-slate-400" /><span className="text-xs font-black text-slate-700">{player.goals} <span className="text-slate-400 font-bold uppercase tracking-tighter">C</span></span></div>
                          <div className="flex items-center gap-1.5"><Wind className="h-3.5 w-3.5 text-slate-400" /><span className="text-xs font-black text-slate-700">{player.blows} <span className="text-slate-400 font-bold uppercase tracking-tighter">S</span></span></div>
                          <div className="flex items-center gap-1.5"><Trophy className="h-3.5 w-3.5 text-slate-400" /><span className="text-xs font-black text-slate-700">{player.wins} <span className="text-slate-400 font-bold uppercase tracking-tighter">W</span></span></div>
                          <div className="flex items-center gap-1.5"><Star className="h-3.5 w-3.5 text-amber-500" /><span className="text-xs font-black text-amber-700">{player.awardBonus} <span className="text-amber-400 font-bold uppercase tracking-tighter">P</span></span></div>
                          {player.status === 'eliminated' && <div className="flex items-center gap-1.5"><Zap className="h-3.5 w-3.5 text-indigo-500" /><span className="text-xs font-black text-indigo-700">{player.bonusScia} <span className="text-indigo-400 font-bold uppercase tracking-tighter">B</span></span></div>}
                        </div>
                      </div>
                      <div className="shrink-0 rounded-2xl border border-slate-200 bg-white px-5 py-4 text-center shadow-sm group-hover:border-beer-200 group-hover:bg-beer-50/30 transition-colors">
                        <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">{t('fanta_points_label')}</div>
                        <div className="mt-1 text-3xl font-black tracking-tighter text-slate-950">{player.fantasyPoints}</div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="space-y-6">
          <div className={panelClass}>
            <div className="flex items-center gap-2 text-lg font-black text-indigo-950"><History className="h-5 w-5 text-indigo-600" />{t('fanta_bonus_scia_active')}</div>
            <div className="mt-4 text-sm font-semibold text-slate-600 leading-relaxed italic">{t('fanta_bonus_scia_help')}</div>
            <div className="mt-4 space-y-3">
              {data.teamsToFollow.map((teamToFollow) => (
                <div key={teamToFollow.id} className="rounded-2xl border border-indigo-100 bg-indigo-50/50 p-4 shadow-sm">
                  <div className="text-sm font-black text-indigo-950">{teamToFollow.teamName}</div>
                  <div className="mt-1 text-xs font-bold text-indigo-700 uppercase tracking-tighter">{tWithVars('fanta_bonus_reason', { name: teamToFollow.followingFor })}</div>
                </div>
              ))}
              {data.teamsToFollow.length === 0 && <div className="rounded-2xl border border-dashed border-slate-200 p-4 text-center text-xs font-bold text-slate-400 italic">{t('fanta_no_bonus_active')}</div>}
            </div>
          </div>

          <div className={panelClass}>
            <div className="text-lg font-black text-slate-950">{t('fanta_next_actions')}</div>
            <div className="mt-4 space-y-3">
              <button type="button" onClick={onOpenPlayers} className="group flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-4 text-left transition hover:bg-slate-50">
                <div><div className="text-sm font-black text-slate-950">{t('fanta_live_stats_link')}</div><div className="mt-0.5 text-xs font-semibold text-slate-500">{t('fanta_live_stats_desc')}</div></div>
                <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:translate-x-1 transition-transform" />
              </button>
              <button type="button" onClick={onOpenStandings} className="group flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-4 text-left transition hover:bg-slate-50">
                <div><div className="text-sm font-black text-slate-950">{t('fanta_standings_link')}</div><div className="mt-0.5 text-xs font-semibold text-slate-500">{t('fanta_standings_desc')}</div></div>
                <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:translate-x-1 transition-transform" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <FantaQuickHelp topics={['roles', 'scoring', 'replacements']} onOpenRules={onOpenRules} compact title={t('fanta_need_help')} />
    </div>
  );
};
