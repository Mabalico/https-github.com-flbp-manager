import React from 'react';
import { ArrowLeft, UserRound, Loader2, Trophy } from 'lucide-react';
import { fetchFantaPlayerContributions, fetchFantaPlayerStandings, splitFantaRealPlayerKey } from '../../services/fantabeerpong/fantaSupabaseService';
import { getPlayerKeyLabel } from '../../services/playerIdentity';
import { useTranslation } from '../../App';
import { MetricCard, panelClass } from './_shared';

const statusBadgeClass = (status: 'live' | 'eliminated' | 'waiting') =>
  status === 'eliminated' ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700';
const statusLabel = (t: (key: string) => string, status: 'live' | 'eliminated' | 'waiting') =>
  status === 'eliminated' ? t('fanta_players_status_eliminated') : t('fanta_players_status_live');

interface Props { playerId: string; onBack: () => void; onOpenMyTeam?: () => void; }

export const FantaPlayerDetail: React.FC<Props> = ({ playerId, onBack, onOpenMyTeam }) => {
  const { t } = useTranslation();
  const [loading, setLoading] = React.useState(true);
  const [data, setData] = React.useState<any>(null);

  React.useEffect(() => {
    async function load() {
      setLoading(true);
      const contributions = await fetchFantaPlayerContributions(playerId);
      const standings = await fetchFantaPlayerStandings();

      const sortedStandings = [...standings].sort((a,b) => (b.total_points || 0) - (a.total_points || 0));
      const { playerId: basePlayerId, realTeamId } = splitFantaRealPlayerKey(playerId);
      const rankIndex = sortedStandings.findIndex(row => row.player_key === playerId
        || (row.player_key === basePlayerId && row.real_team_id === realTeamId));
      const rank = rankIndex !== -1 ? rankIndex + 1 : '-';
      const playerStanding = rankIndex < 0 ? null : sortedStandings[rankIndex];

      const totalGoals = playerStanding?.points_from_goals || contributions.reduce((acc, c) => acc + (c.canestri || 0), 0);
      const totalBlows = playerStanding?.points_from_blows || contributions.reduce((acc, c) => acc + ((c.soffi || 0) * 2), 0);
      const totalWins = playerStanding?.points_from_wins || 0;
      const totalScia = playerStanding?.bonus_scia || 0;
      const totalAwards = playerStanding?.points_from_awards || 0;
      const totalPoints = playerStanding?.total_points || 0;

      const label = getPlayerKeyLabel(basePlayerId);
      
      const inGameLabel = t('fanta_status_live');
      const realTeamName = playerStanding?.real_team_name || contributions.find((c: any) => c.team_name)?.team_name || inGameLabel;

      const status = playerStanding?.status || 'waiting';
      
      // The key keeps the name in lower case: show the stored name when there is one.
      const displayName = playerStanding?.player_name || contributions.find((c: any) => c.player_name)?.player_name || label.name;
      setData({
        playerName: displayName,
        realTeamName,
        roleLabel: t('fanta_players_label_player'),
        rank,
        status,
        note: playerStanding?.status === 'eliminated' && playerStanding?.eliminated_by_team_name
          ? t('fanta_player_detail_eliminated_note').replace('{name}', playerStanding.eliminated_by_team_name)
          : t('fanta_player_detail_live_note').replace('{name}', displayName),
        summaryCards: [
          { id: 's1', label: t('fanta_players_label_points'), value: totalPoints.toString(), hint: `${t('fanta_standings_rank')} #${rank}` },
          { id: 's2', label: t('fanta_standings_goals'), value: totalGoals.toString(), hint: t('fanta_player_detail_goals_hint') },
          { id: 's3', label: t('fanta_standings_blows'), value: totalBlows.toString(), hint: t('fanta_player_detail_blows_hint') },
          { id: 's4', label: t('fanta_standings_wins'), value: totalWins.toString(), hint: t('fanta_player_detail_wins_hint') },
          { id: 's5', label: t('fanta_final_awards'), value: totalAwards.toString(), hint: t('fanta_final_awards_desc') },
          { id: 's6', label: t('fanta_bonus_scia'), value: totalScia.toString(), hint: t('fanta_player_detail_scia_hint') },
          { id: 's7', label: t('fanta_player_detail_reported_matches'), value: contributions.length.toString(), hint: t('fanta_player_detail_matches_hint') },
        ],
        contributionRows: contributions.map((c: any) => ({
          id: c.id,
          label: t('fanta_player_detail_match_vs').replace('{team}', c.opponent_team_name || 'BYE'),
          helper: t('fanta_player_detail_match_helper')
            .replace('{round}', c.tournament_matches?.round_name || c.tournament_matches?.group_name || c.tournament_matches?.round || t('not_available_short'))
            .replace('{score}', `${c.tournament_matches?.score_a ?? 0}-${c.tournament_matches?.score_b ?? 0}`),
          valueLabel: `+${c.canestri || 0} C / +${c.soffi || 0} S`
        }))
      });
      setLoading(false);
    }
    load();
  }, [playerId, t]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-40">
        <Loader2 className="h-10 w-10 animate-spin text-beer-500" />
        <p className="mt-4 font-black uppercase tracking-widest text-slate-500 text-sm">{t('fanta_player_detail_loading')}</p>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="rounded-[24px] border border-slate-200 bg-gradient-to-r from-slate-50 to-white p-4 shadow-sm md:rounded-[30px] md:p-7">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 rounded-full border border-blue-100 bg-blue-50 px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-blue-700"><UserRound className="h-3.5 w-3.5" />{t('fanta_player_detail_badge')}</div>
            <h1 className="mt-3 truncate text-2xl font-black uppercase tracking-tight text-slate-950 sm:text-3xl">{data.playerName}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-2">
               <span className="text-sm font-bold text-slate-600">{data.realTeamName} · {data.roleLabel}</span>
               <span className={`inline-flex rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-wide ${statusBadgeClass(data.status)}`}>{statusLabel(t, data.status)}</span>
            </div>
            <div className="mt-2 text-sm font-semibold leading-6 text-slate-600">{data.note}</div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 md:flex">
            {onOpenMyTeam && <button type="button" onClick={onOpenMyTeam} className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-black text-slate-700 shadow-sm transition hover:bg-slate-50">{t('fanta_shell_my_team')}</button>}
            <button type="button" onClick={onBack} className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-black text-slate-700 shadow-sm transition hover:bg-slate-50"><ArrowLeft className="h-4 w-4" />{t('back')}</button>
          </div>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-7">{data.summaryCards.map((card: any) => <MetricCard key={card.id} label={card.label} value={card.value} hint={card.hint} />)}</div>
      <div className={panelClass}>
        <div className="text-xl font-black tracking-tight text-slate-950">{t('fanta_player_detail_breakdown')}</div>
        <div className="mt-4 space-y-3">
          {data.contributionRows.map((row: any) => (
            <div key={row.id} className="rounded-[22px] border border-slate-200 bg-slate-50 px-4 py-4 hover:bg-white hover:shadow-md transition-all">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Trophy className="h-3.5 w-3.5 text-slate-400" />
                    <div className="text-sm font-black text-slate-950 truncate">{row.label}</div>
                  </div>
                  <div className="mt-1 text-xs font-bold leading-6 text-slate-500 uppercase tracking-tight">{row.helper}</div>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white px-4 py-2 text-center text-lg font-black tabular-nums text-slate-950 shadow-sm sm:text-xl">{row.valueLabel}</div>
              </div>
            </div>
          ))}
          {data.contributionRows.length === 0 && (
            <div className="py-10 text-center text-sm font-bold text-slate-400 italic">{t('fanta_player_detail_no_contributions')}</div>
          )}
        </div>
      </div>
      <div className={panelClass}>
        <div className="text-xl font-black tracking-tight text-slate-950">{t('fanta_player_detail_deep_links')}</div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {onOpenMyTeam && <button type="button" onClick={onOpenMyTeam} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-4 text-sm font-black uppercase tracking-wider text-slate-700 shadow-sm transition hover:bg-slate-50 hover:border-beer-500/50"><UserRound className="h-4 w-4" /> {t('fanta_shell_my_team')}</button>}
          <button type="button" onClick={onBack} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-4 text-sm font-black uppercase tracking-wider text-slate-700 shadow-sm transition hover:bg-slate-50 hover:border-beer-500/50"><ArrowLeft className="h-4 w-4" /> {t('back')}</button>
        </div>
      </div>
    </div>
  );
};
