import React from 'react';
import { ArrowDown, ArrowUpDown, Loader2, Search, Shield, Users, X } from 'lucide-react';
import { useTranslation } from '../../App';
import { fantaRealPlayerKey, fetchFantaPlayerStandings, fetchFantaStandings, fetchUserFantaTeam, invalidateFantaConfigCache } from '../../services/fantabeerpong/fantaSupabaseService';
import { FANTA_APP_CHANGE_EVENT, readPlayerPresenceSnapshot } from '../../services/playerAppService';
import type { FantaGeneralStandingsRow, FantaPlayersStandingsRow } from '../../services/fantabeerpong/types';
import { panelClass, useFantaPreTournament } from './_shared';

interface Props {
  onOpenMyTeam: () => void;
  onOpenStandings: () => void;
  onOpenPlayerDetail?: (playerId: string) => void;
}

type SortField = 'rank' | 'fantasyPoints' | 'livePoints' | 'selectedByTeams' | 'goals' | 'blows' | 'wins' | 'awardBonus' | 'bonusScia';
const stickyTh = 'sticky top-0 z-10 bg-slate-50/95 supports-[backdrop-filter]:bg-slate-50/90 backdrop-blur';
const thPad = 'px-3 py-3 md:px-4';
const tdPad = 'px-3 py-3 md:px-4';

const statusBadgeClass = (status: FantaPlayersStandingsRow['status']) =>
  status === 'eliminated' ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700';
const statusLabel = (t: (k: string) => string, status: FantaPlayersStandingsRow['status']) =>
  status === 'eliminated' ? t('fanta_players_status_eliminated') : t('fanta_players_status_live');
const sortCopy = <T,>(items: readonly T[], compareFn: (left: T, right: T) => number): T[] =>
  [...items].sort(compareFn);

export const FantaPlayersStandingsSection: React.FC<Props> = ({ onOpenMyTeam, onOpenStandings, onOpenPlayerDetail }) => {
  const { t } = useTranslation();
  const [rows, setRows] = React.useState<FantaPlayersStandingsRow[]>([]);
  const [teamRows, setTeamRows] = React.useState<Pick<FantaGeneralStandingsRow, 'id' | 'teamName' | 'totalPoints'>[] | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [searchTerm, setSearchTerm] = React.useState('');
  const [onlyLive, setOnlyLive] = React.useState(false);
  const [onlyMyPlayers, setOnlyMyPlayers] = React.useState(false);
  const [sortField, setSortField] = React.useState<SortField>('fantasyPoints');
  const [session] = React.useState(readPlayerPresenceSnapshot());
  const [reloadKey, setReloadKey] = React.useState(0);
  const isPreTournament = useFantaPreTournament(reloadKey);

  React.useEffect(() => {
    const refresh = () => {
      invalidateFantaConfigCache();
      setReloadKey((key) => key + 1);
    };
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener(FANTA_APP_CHANGE_EVENT, refresh as EventListener);
    window.addEventListener('flbp:live-state-committed', refresh as EventListener);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.removeEventListener(FANTA_APP_CHANGE_EVENT, refresh as EventListener);
      window.removeEventListener('flbp:live-state-committed', refresh as EventListener);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    fetchFantaStandings()
      .then((standings) => {
        if (!cancelled) setTeamRows(standings.map((row) => ({
          id: row.team_id, teamName: row.team_name, totalPoints: row.total_points ?? 0,
        })));
      })
      .catch((error) => {
        console.warn('Classifica squadre Fanta non disponibile', error);
        if (!cancelled) setTeamRows([]);
      });
    return () => { cancelled = true; };
  }, [reloadKey]);

  React.useEffect(() => {
    // A failed read must end the spinner, and an older reload must not overwrite a newer one.
    let cancelled = false;
    async function load() {
      setLoading(true);
      const [rawRows, userTeam] = await Promise.all([
        fetchFantaPlayerStandings(),
        // The player's own team only marks rows: without it the standings still show.
        session?.accountId ? fetchUserFantaTeam(session.accountId).catch(() => null) : Promise.resolve(null)
      ]);
      if (cancelled) return;

      const myRoster = userTeam?.roster || [];

      const ordered = sortCopy(rawRows, (left, right) => {
        if ((right.total_points || 0) !== (left.total_points || 0)) return (right.total_points || 0) - (left.total_points || 0);
        if ((right.points_from_wins || 0) !== (left.points_from_wins || 0)) return (right.points_from_wins || 0) - (left.points_from_wins || 0);
        return (right.points_from_goals || 0) - (left.points_from_goals || 0);
      });
      const mapped = ordered.map((r, idx): FantaPlayersStandingsRow => ({
        id: r.player_key,
        rank: idx + 1,
        playerName: r.player_name,
        realTeamName: r.real_team_name || 'N/D',
        fantasyPoints: r.total_points || 0,
        livePoints: r.live_points || r.total_points || 0,
        selectedByTeams: r.selected_by_teams || 0,
        goals: r.points_from_goals || 0,
        blows: r.points_from_blows || 0,
        wins: r.points_from_wins || 0,
        awardBonus: r.points_from_awards || 0,
        bonusScia: r.bonus_scia || 0,
        status: r.status || 'waiting',
        roleLabel: t('fanta_players_label_player'),
        note: r.status === 'eliminated' && r.eliminated_by_team_name
          ? t('fanta_eliminated_by').replace('{name}', r.eliminated_by_team_name)
          : t('fanta_sync_note'),
        isInMyTeam: myRoster.some(player => r.player_key === fantaRealPlayerKey(player.player_id, player.real_team_id)
          || (r.player_key === player.player_id && (!r.real_team_id || !player.real_team_id || r.real_team_id === player.real_team_id)))
      }));
      setRows(mapped);
    }
    load()
      .catch((error) => {
        console.warn('Classifica giocatori Fanta non disponibile', error);
        if (!cancelled) setRows([]);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [session, reloadKey]);

  const featuredPlayer = rows.length > 0 ? sortCopy(rows, (a,b) => b.fantasyPoints - a.fantasyPoints)[0] : null;

  const filteredRows = sortCopy(rows
    .filter((row) => row.playerName.toLowerCase().includes(searchTerm.trim().toLowerCase()) || row.realTeamName.toLowerCase().includes(searchTerm.trim().toLowerCase()))
    .filter((row) => !onlyLive || row.status === 'live')
    .filter((row) => !onlyMyPlayers || row.isInMyTeam),
    (left, right) => {
      const primary = sortField === 'rank' ? left.rank - right.rank : (right[sortField as keyof FantaPlayersStandingsRow] as number) - (left[sortField as keyof FantaPlayersStandingsRow] as number);
      return primary !== 0 ? primary : left.playerName.localeCompare(right.playerName, 'it', { sensitivity: 'base' });
    });

  const SortTh: React.FC<{ field: SortField; label: string }> = ({ field, label }) => (
    <th className={`${thPad} ${stickyTh} text-center`}>
      <button type="button" onClick={() => setSortField(field)} className={`inline-flex w-full items-center justify-center gap-1 rounded-md px-2 py-1 text-xs font-black uppercase tracking-wide outline-none transition focus-visible:ring-2 focus-visible:ring-beer-500 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-50 ${sortField === field ? 'text-beer-700' : 'text-slate-500 hover:text-beer-600'}`}>
        <span>{label}</span>{sortField === field ? <ArrowDown className="h-3.5 w-3.5" /> : <ArrowUpDown className="h-3.5 w-3.5" />}
      </button>
    </th>
  );

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-40">
        <Loader2 className="h-10 w-10 animate-spin text-beer-500" />
        <p className="mt-4 font-black uppercase tracking-widest text-slate-500 text-sm">{t('fanta_players_loading')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="rounded-[26px] border border-slate-200 bg-gradient-to-r from-slate-50 to-white p-5 shadow-sm md:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-beer-100 bg-beer-50 px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-beer-700"><Users className="h-3.5 w-3.5" />{t(isPreTournament ? 'fanta_standings_edition_pretournament' : 'fanta_standings_edition_live')}</div>
            <div className="mt-3 text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">{t('fanta_players_title')}</div>
            <div className="mt-2 text-sm font-semibold leading-6 text-slate-600">{t('fanta_players_subtitle')}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onOpenMyTeam} className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-black uppercase tracking-wide text-slate-700 transition hover:bg-slate-50"><Shield className="h-4 w-4" />{t('fanta_standings_goto_myteam')}</button>
            <button type="button" onClick={onOpenStandings} className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-beer-500 px-4 py-2.5 text-sm font-black uppercase tracking-wide text-slate-950 transition hover:bg-beer-600">{t('fanta_players_goto_standings')}</button>
          </div>
        </div>
      </div>

      {featuredPlayer && (
        <div className={panelClass}>
          <div className="text-xl font-black tracking-tight text-slate-950">{t('fanta_players_best_perf_title')}</div>
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 shadow-sm hover:shadow-md transition-shadow"><div className="text-[11px] font-black uppercase tracking-wide text-slate-500">{t('fanta_players_label_player')}</div><div className="mt-1 text-base font-black text-slate-950 truncate">{featuredPlayer.playerName}</div><div className="mt-1 text-xs font-bold text-slate-500 truncate">{featuredPlayer.realTeamName}</div></div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 shadow-sm hover:shadow-md transition-shadow"><div className="text-[11px] font-black uppercase tracking-wide text-slate-500">{t('fanta_players_label_status')}</div><div className="mt-1 text-base font-black text-slate-950">{statusLabel(t, featuredPlayer.status)}</div></div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 shadow-sm hover:shadow-md transition-shadow"><div className="text-[11px] font-black uppercase tracking-wide text-slate-500">{t('fanta_players_label_points')}</div><div className="mt-1 text-xl font-black text-slate-950">{featuredPlayer.fantasyPoints}</div></div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 shadow-sm hover:shadow-md transition-shadow"><div className="text-[11px] font-black uppercase tracking-wide text-slate-500">{t('fanta_players_label_selected')}</div><div className="mt-1 text-xl font-black text-slate-950">{featuredPlayer.selectedByTeams} {t('fanta_history_teams_label')}</div></div>
          </div>
        </div>
      )}

      <div role="toolbar" className="flex flex-col gap-4 rounded-[26px] border border-slate-200 bg-white p-4 shadow-sm md:flex-row md:items-center md:justify-between">
        <div className="relative w-full md:w-96">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input type="text" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder={t('fanta_players_search_placeholder')} className="w-full rounded-xl border border-slate-200 py-2.5 pl-10 pr-10 text-sm font-bold text-slate-700 outline-none transition focus-visible:ring-2 focus-visible:ring-beer-500/60 focus-visible:ring-offset-2" />
          {searchTerm && <button type="button" onClick={() => setSearchTerm('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><X className="h-4 w-4" /></button>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setOnlyLive((v) => !v)} className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-black uppercase tracking-wide transition ${onlyLive ? 'bg-beer-500 text-slate-950' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>{t('fanta_players_filter_live')}</button>
          <button type="button" onClick={() => setOnlyMyPlayers((v) => !v)} className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-black uppercase tracking-wide transition ${onlyMyPlayers ? 'bg-beer-500 text-slate-950' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>{t('fanta_players_filter_myteam')}</button>
        </div>
      </div>

      <div className="space-y-3 md:hidden">
        {filteredRows.map((row) => (
          <button
            key={row.id}
            type="button"
            onClick={() => onOpenPlayerDetail?.(row.id)}
            className={`w-full rounded-[22px] border p-4 text-left shadow-sm transition active:scale-[0.99] ${row.isInMyTeam ? 'border-beer-200 bg-beer-50/70' : 'border-slate-200 bg-white'}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-black ${row.rank === 1 ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}>#{row.rank}</span>
                  <div className="min-w-0">
                    <div className="truncate text-base font-black text-slate-950">{row.playerName}</div>
                    <div className="truncate text-[11px] font-bold uppercase tracking-tight text-slate-500">{row.realTeamName}</div>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <span className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wide ${statusBadgeClass(row.status)}`}>{statusLabel(t, row.status)}</span>
                  {row.isInMyTeam && <span className="inline-flex rounded-full border border-beer-200 bg-white px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-beer-700">{t('fanta_players_mine_badge')}</span>}
                </div>
              </div>
              <div className="shrink-0 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-center shadow-sm">
                <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">{t('fanta_standings_points')}</div>
                <div className="mt-0.5 text-2xl font-black text-slate-950">{row.fantasyPoints}</div>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-5 gap-2 text-center">
              <div className="rounded-xl bg-slate-50 px-2 py-2"><div className="text-[9px] font-black uppercase text-slate-500">{t('fanta_standings_goals')}</div><div className="text-sm font-black text-slate-950">{row.goals}</div></div>
              <div className="rounded-xl bg-slate-50 px-2 py-2"><div className="text-[9px] font-black uppercase text-slate-500">{t('fanta_standings_blows')}</div><div className="text-sm font-black text-slate-950">{row.blows}</div></div>
              <div className="rounded-xl bg-slate-50 px-2 py-2"><div className="text-[9px] font-black uppercase text-slate-500">{t('fanta_standings_wins')}</div><div className="text-sm font-black text-slate-950">{row.wins}</div></div>
              <div className="rounded-xl bg-amber-50 px-2 py-2"><div className="text-[9px] font-black uppercase text-amber-700">{t('fanta_final_awards')}</div><div className="text-sm font-black text-amber-800">{row.awardBonus}</div></div>
              <div className="rounded-xl bg-indigo-50 px-2 py-2"><div className="text-[9px] font-black uppercase text-indigo-600">{t('fanta_standings_scia')}</div><div className="text-sm font-black text-indigo-700">{row.bonusScia}</div></div>
            </div>
          </button>
        ))}
        {filteredRows.length === 0 && (
          <div className="rounded-[22px] border border-dashed border-slate-200 bg-white px-5 py-12 text-center text-sm font-bold italic text-slate-400">
            {t('fanta_players_not_found')}
          </div>
        )}
      </div>

      <div className="hidden overflow-hidden rounded-[26px] border border-slate-200 bg-white shadow-sm md:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1100px] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-black uppercase tracking-wider text-slate-500">
              <tr>
                <th className={`${thPad} ${stickyTh} w-20 text-center`}>{t('fanta_standings_rank')}</th>
                <th className={`${thPad} ${stickyTh} min-w-[200px]`}>{t('fanta_players_label_player')}</th>
                <th className={`${thPad} ${stickyTh} text-center`}>{t('fanta_players_real_team')}</th>
                <SortTh field="fantasyPoints" label={t('fanta_standings_points')} />
                <SortTh field="goals" label={t('fanta_standings_goals')} />
                <SortTh field="blows" label={t('fanta_standings_blows')} />
                <SortTh field="wins" label={t('fanta_standings_wins')} />
                <SortTh field="awardBonus" label={t('fanta_final_awards')} />
                <SortTh field="bonusScia" label={t('fanta_standings_scia')} />
                <SortTh field="selectedByTeams" label={t('fanta_players_chosen_count')} />
                <th className={`${thPad} ${stickyTh} text-center`}>{t('fanta_players_label_status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {filteredRows.map((row) => (
                <tr key={row.id} className={row.isInMyTeam ? 'bg-beer-50/40 hover:bg-beer-50/60 transition-colors' : 'bg-white hover:bg-slate-50/50 transition-colors'}>
                  <td className={`${tdPad} text-center`}><span className={`inline-flex h-9 w-9 items-center justify-center rounded-xl text-xs font-black shadow-sm ${row.rank === 1 ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}>{row.rank}</span></td>
                  <td className={tdPad}>
                    <button type="button" onClick={() => onOpenPlayerDetail?.(row.id)} className="w-full rounded-xl text-left transition hover:text-beer-700">
                      <div className="flex items-center gap-2">
                        <div className="min-w-0 flex-1"><div className="truncate text-base font-black text-slate-950">{row.playerName}</div></div>
                        {row.isInMyTeam && <span className="inline-flex rounded-md border border-beer-200 bg-beer-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-beer-700">{t('fanta_players_mine_badge')}</span>}
                      </div>
                    </button>
                  </td>
                  <td className={`${tdPad} text-center font-black text-slate-900 truncate max-w-[150px]`}>{row.realTeamName}</td>
                  <td className={`${tdPad} text-center font-black text-lg text-slate-950`}>{row.fantasyPoints}</td>
                  <td className={`${tdPad} text-center font-bold text-slate-600`}>{row.goals}</td>
                  <td className={`${tdPad} text-center font-bold text-slate-600`}>{row.blows}</td>
                  <td className={`${tdPad} text-center font-bold text-slate-600`}>{row.wins}</td>
                  <td className={`${tdPad} text-center font-bold text-amber-700`}>{row.awardBonus}</td>
                  <td className={`${tdPad} text-center font-bold text-slate-600`}>{row.bonusScia}</td>
                  <td className={`${tdPad} text-center font-black text-slate-900`}>{row.selectedByTeams}</td>
                  <td className={`${tdPad} text-center`}><span className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-black uppercase tracking-wide ${statusBadgeClass(row.status)}`}>{statusLabel(t, row.status)}</span></td>
                </tr>
              ))}
              {filteredRows.length === 0 && (
                <tr>
                  <td colSpan={11} className="py-20 text-center text-sm font-bold text-slate-400 italic">{t('fanta_players_not_found')}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <section className={panelClass} aria-labelledby="fanta-team-standings">
        <h2 id="fanta-team-standings" className="text-xl font-black tracking-tight text-slate-950">{t('fanta_standings_title')}</h2>
        {teamRows?.length ? (
          <table aria-labelledby="fanta-team-standings" className="mt-4 w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs font-black uppercase tracking-wide text-slate-500">
              <tr>
                <th scope="col" className="w-12 py-2">{t('fanta_standings_rank')}</th>
                <th scope="col" className="px-2 py-2">{t('fanta_standings_team')}</th>
                <th scope="col" className="py-2 text-right">{t('fanta_standings_points')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {teamRows.map((team, index) => (
                <tr key={team.id}>
                  <td className="py-3 font-bold tabular-nums text-slate-500">#{index + 1}</td>
                  <th scope="row" className="px-2 py-3 font-bold text-slate-950 [overflow-wrap:anywhere]">{team.teamName}</th>
                  <td className="py-3 text-right font-black tabular-nums text-slate-950">{team.totalPoints}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="mt-4 text-sm font-semibold text-slate-500">{t(teamRows ? 'no_data_available' : 'fanta_standings_syncing')}</p>
        )}
      </section>
    </div>
  );
};
