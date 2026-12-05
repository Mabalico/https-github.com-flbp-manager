import React from 'react';
import { ArrowLeft, ArrowRight, Loader2, Sparkles, Star, Target, Trophy, Wind, Zap } from 'lucide-react';
import { fetchFantaArchivedEditionDetail, splitFantaRealPlayerKey } from '../../services/fantabeerpong/fantaSupabaseService';
import type { FantaArchivedEditionDetail } from '../../services/fantabeerpong/types';
import { readPlayerPresenceSnapshot } from '../../services/playerAppService';
import { useTranslation } from '../../App';
import { MetricCard, panelClass } from './_shared';

interface Props {
  editionId: string;
  onBack: () => void;
}

export const FantaHistoryEditionDetail: React.FC<Props> = ({ editionId, onBack }) => {
  const { t } = useTranslation();
  const [data, setData] = React.useState<FantaArchivedEditionDetail | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [detailView, setDetailView] = React.useState<'overview' | 'standings' | 'team' | 'player'>('overview');
  const [selectedTeamId, setSelectedTeamId] = React.useState<string | null>(null);
  const [selectedPlayerId, setSelectedPlayerId] = React.useState<string | null>(null);
  const [playerListMode, setPlayerListMode] = React.useState<'top' | 'all'>('top');

  React.useEffect(() => {
    setDetailView('overview');
    setSelectedTeamId(null);
    setSelectedPlayerId(null);
    setPlayerListMode('top');
  }, [editionId]);

  React.useEffect(() => {
    let alive = true;
    async function load() {
      setLoading(true);
      try {
        const result = await fetchFantaArchivedEditionDetail(editionId);
        if (alive) setData(result);
      } finally {
        if (alive) setLoading(false);
      }
    }
    load();
    return () => { alive = false; };
  }, [editionId]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-40">
        <Loader2 className="h-10 w-10 animate-spin text-beer-500" />
        <p className="mt-4 text-sm font-black uppercase tracking-widest text-slate-500">{t('fanta_history_detail_loading')}</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="py-20 text-center animate-fade-in">
        <Trophy className="mx-auto h-12 w-12 text-slate-200" />
        <p className="mt-4 font-bold italic text-slate-500">{t('fanta_history_detail_not_found')}</p>
        <button onClick={onBack} className="mt-4 text-xs font-black uppercase tracking-widest text-beer-600 underline underline-offset-4">{t('fanta_history_detail_back')}</button>
      </div>
    );
  }

  const podium = data.standings.slice(0, 3);
  const session = readPlayerPresenceSnapshot();
  const personalRow = session?.accountId ? data.standings.find((row) => row.userId === session.accountId) : null;
  const selectedTeam = selectedTeamId ? data.standings.find((row) => row.teamId === selectedTeamId) : null;
  const selectedTeamPlayers = selectedTeamId ? data.teamPlayers.filter((row) => row.teamId === selectedTeamId) : [];
  const archivedPlayers = data.allPlayers?.length ? data.allPlayers : data.topPlayers;
  const displayedPlayers = playerListMode === 'top' ? archivedPlayers.slice(0, 10) : archivedPlayers;
  const selectedRosterPlayer = selectedPlayerId ? selectedTeamPlayers.find(row => row.playerId === selectedPlayerId) : null;
  const selectedPlayer = selectedPlayerId ? archivedPlayers.find(row => row.playerId === selectedPlayerId
    || (selectedRosterPlayer && row.playerId === splitFantaRealPlayerKey(selectedPlayerId).playerId
      && row.realTeamName === selectedRosterPlayer.realTeamName)) || (selectedRosterPlayer ? {
    playerId: selectedRosterPlayer.playerId,
    rank: 0,
    playerName: selectedRosterPlayer.playerName,
    realTeamName: selectedRosterPlayer.realTeamName,
    totalPoints: selectedRosterPlayer.totalPoints,
    goals: selectedRosterPlayer.goals,
    blows: selectedRosterPlayer.blows,
    wins: selectedRosterPlayer.wins,
    awardBonus: selectedRosterPlayer.awardBonus,
    bonusScia: selectedRosterPlayer.bonusScia,
  } : null) : null;
  const openTeamDetail = (teamId: string) => {
    setSelectedTeamId(teamId);
    setSelectedPlayerId(null);
    setDetailView('team');
  };
  const openPlayerDetail = (playerId: string) => {
    setSelectedPlayerId(playerId);
    setSelectedTeamId(null);
    setDetailView('player');
  };
  const openTeamPlayerDetail = (playerId: string) => {
    setSelectedPlayerId(playerId);
    setDetailView('player');
  };

  if (detailView === 'team' && selectedTeam) {
    const roleLabel = (role: string) => {
      if (role === 'captain') return 'Capitano';
      if (role === 'defender') return 'Difensore';
      return 'Giocatore';
    };
    const statusLabel = (status?: string | null) => status === 'eliminated' ? 'Eliminato' : 'In gioco';

    return (
      <div className="space-y-5 animate-fade-in">
        <div className="rounded-[30px] border border-slate-200 bg-gradient-to-r from-slate-50 to-white p-5 shadow-sm md:p-7">
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-amber-100 bg-amber-50 px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-amber-700">Dettaglio squadra archiviata</div>
              <h1 className="mt-3 text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">{selectedTeam.teamName}</h1>
              <p className="mt-2 text-sm font-semibold leading-6 text-slate-600">Rank #{selectedTeam.rank} · {selectedTeam.totalPoints} punti finali</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setDetailView('standings')} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-black text-slate-700 shadow-sm transition hover:bg-slate-50">
                <ArrowLeft className="h-4 w-4" />
                Classifica
              </button>
              <button type="button" onClick={() => setDetailView('overview')} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-black text-slate-700 shadow-sm transition hover:bg-slate-50">
                Edizione
              </button>
            </div>
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          <MetricCard label={t('fanta_standings_points')} value={String(selectedTeam.totalPoints)} hint="Punti finali" />
          <MetricCard label={t('fanta_standings_goals')} value={String(selectedTeam.goals)} hint="Punti da canestri" />
          <MetricCard label={t('fanta_standings_blows')} value={String(selectedTeam.blows)} hint="Punti da soffi" />
          <MetricCard label={t('fanta_final_awards')} value={String(selectedTeam.awardBonus)} hint="Premi finali del torneo" />
          <MetricCard label={t('fanta_standings_scia')} value={String(selectedTeam.bonusScia)} hint="Bonus Scia finale" />
        </div>
        <div className={panelClass}>
          <div className="text-xl font-black tracking-tight text-slate-950">Breakdown finale</div>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3"><div className="text-[10px] font-black uppercase tracking-widest text-slate-500">{t('fanta_standings_wins')}</div><div className="mt-1 text-2xl font-black text-slate-950">{selectedTeam.wins}</div></div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3"><div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Giocatori in gioco</div><div className="mt-1 text-2xl font-black text-slate-950">{selectedTeam.playersInGame}</div></div>
          </div>
        </div>

        <div className={panelClass}>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <div className="text-xl font-black tracking-tight text-slate-950">Giocatori della squadra</div>
              <p className="mt-1 text-sm font-bold leading-6 text-slate-500">Rosa archiviata con ruolo, squadra reale e punti finali.</p>
            </div>
            <div className="text-sm font-black uppercase tracking-wide text-slate-500">{selectedTeamPlayers.length}/4 giocatori</div>
          </div>

          {selectedTeamPlayers.length > 0 ? (
            <div className="mt-5 grid gap-3 lg:grid-cols-2">
              {selectedTeamPlayers.map((player) => (
                <button key={`${player.teamId}-${player.playerId}`} type="button" onClick={() => openTeamPlayerDetail(player.playerId)} className="rounded-[22px] border border-slate-200 bg-slate-50 px-4 py-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:bg-white hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-beer-500/60 focus-visible:ring-offset-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-base font-black text-slate-950">{player.playerName}</div>
                      <div className="mt-1 truncate text-xs font-bold uppercase tracking-tight text-slate-500">{player.realTeamName}</div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <span className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wide ${player.role === 'captain' ? 'border-amber-200 bg-amber-50 text-amber-700' : player.role === 'defender' ? 'border-sky-200 bg-sky-50 text-sky-700' : 'border-slate-200 bg-white text-slate-600'}`}>
                          {roleLabel(player.role)}
                        </span>
                        <span className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wide ${player.status === 'eliminated' ? 'border-slate-200 bg-white text-slate-500' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
                          {statusLabel(player.status)}
                        </span>
                      </div>
                    </div>
                    <div className="shrink-0 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-center shadow-sm">
                      <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">{t('fanta_points_label')}</div>
                      <div className="mt-1 text-2xl font-black text-slate-950">{player.totalPoints}</div>
                    </div>
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-2 text-center sm:grid-cols-5">
                    <div className="rounded-xl bg-white px-2 py-2"><div className="text-[9px] font-black uppercase text-slate-500">{t('fanta_standings_goals')}</div><div className="text-sm font-black text-slate-950">{player.goals}</div></div>
                    <div className="rounded-xl bg-white px-2 py-2"><div className="text-[9px] font-black uppercase text-slate-500">{t('fanta_standings_blows')}</div><div className="text-sm font-black text-slate-950">{player.blows}</div></div>
                    <div className="rounded-xl bg-white px-2 py-2"><div className="text-[9px] font-black uppercase text-slate-500">{t('fanta_standings_wins')}</div><div className="text-sm font-black text-slate-950">{player.wins}</div></div>
                    <div className="rounded-xl bg-amber-50 px-2 py-2"><div className="text-[9px] font-black uppercase text-amber-700">{t('fanta_final_awards')}</div><div className="text-sm font-black text-amber-800">{player.awardBonus}</div></div>
                    <div className="rounded-xl bg-indigo-50 px-2 py-2"><div className="text-[9px] font-black uppercase text-indigo-600">{t('fanta_standings_scia')}</div><div className="text-sm font-black text-indigo-700">{player.bonusScia}</div></div>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="mt-5 rounded-[22px] border border-dashed border-slate-200 bg-slate-50 px-5 py-8 text-center text-sm font-bold text-slate-400">
              La rosa archiviata non è disponibile per questa edizione.
            </div>
          )}
        </div>
      </div>
    );
  }

  if (detailView === 'player' && selectedPlayer) {
    return (
      <div className="space-y-5 animate-fade-in">
        <div className="rounded-[30px] border border-slate-200 bg-gradient-to-r from-slate-50 to-white p-5 shadow-sm md:p-7">
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-indigo-100 bg-indigo-50 px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-indigo-700">Dettaglio giocatore archiviato</div>
              <h1 className="mt-3 text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">{selectedPlayer.playerName}</h1>
              <p className="mt-2 text-sm font-semibold leading-6 text-slate-600">{selectedPlayer.realTeamName}{selectedPlayer.rank > 0 ? ` · Rank #${selectedPlayer.rank}` : ''}</p>
            </div>
            <button type="button" onClick={() => setDetailView(selectedTeamId ? 'team' : 'overview')} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-black text-slate-700 shadow-sm transition hover:bg-slate-50">
              <ArrowLeft className="h-4 w-4" />
              {selectedTeamId ? 'Torna alla squadra' : "Torna all'edizione"}
            </button>
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-6">
          <MetricCard label={t('fanta_standings_points')} value={String(selectedPlayer.totalPoints)} hint="Punti Fanta finali" />
          <MetricCard label={t('fanta_standings_goals')} value={String(selectedPlayer.goals)} hint="Canestri" />
          <MetricCard label={t('fanta_standings_blows')} value={String(selectedPlayer.blows)} hint="Soffi" />
          <MetricCard label={t('fanta_standings_wins')} value={String(selectedPlayer.wins)} hint="Vittorie" />
          <MetricCard label={t('fanta_final_awards')} value={String(selectedPlayer.awardBonus)} hint="Premi del torneo" />
          <MetricCard label={t('fanta_standings_scia')} value={String(selectedPlayer.bonusScia)} hint="Bonus Scia" />
        </div>
      </div>
    );
  }

  if (detailView === 'standings') {
    return (
      <div className="space-y-5 animate-fade-in">
        <div className="rounded-[30px] border border-slate-200 bg-gradient-to-r from-slate-50 to-white p-5 shadow-sm md:p-7">
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-amber-100 bg-amber-50 px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-amber-700">
                <Trophy className="h-3.5 w-3.5" />
                Classifica finale
              </div>
              <h1 className="mt-3 text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">{data.edition.tournamentName}</h1>
              <p className="mt-2 text-sm font-semibold leading-6 text-slate-600">Classifica completa dell'edizione Fanta archiviata.</p>
            </div>
            <button type="button" onClick={() => setDetailView('overview')} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-black text-slate-700 shadow-sm transition hover:bg-slate-50">
              <ArrowLeft className="h-4 w-4" />
              Torna all'edizione
            </button>
          </div>
        </div>

        <div className={panelClass}>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <div className="text-xl font-black tracking-tight text-slate-950">{t('fanta_history_detail_final_standings')}</div>
              <p className="mt-1 text-sm font-bold leading-6 text-slate-500">Clicca una squadra per aprire il dettaglio della rosa e dei punti.</p>
            </div>
            <div className="text-sm font-black uppercase tracking-wide text-slate-500">{data.standings.length} squadre</div>
          </div>

          <div className="mt-5 space-y-3 md:hidden">
            {data.standings.map((row) => {
              const isMine = !!personalRow && row.teamId === personalRow.teamId;
              return (
                <button
                  key={row.teamId}
                  type="button"
                  onClick={() => openTeamDetail(row.teamId)}
                  className={`w-full rounded-[22px] border p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${isMine ? 'border-beer-200 bg-beer-50/70' : 'border-slate-200 bg-white'}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-black ${row.rank === 1 ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}>#{row.rank}</span>
                        <div className="min-w-0">
                          <div className="truncate text-base font-black text-slate-950">{row.teamName}</div>
                          {isMine && <div className="mt-1 text-[10px] font-black uppercase tracking-wide text-beer-700">{t('fanta_standings_mine_badge')}</div>}
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-center shadow-sm">
                      <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">{t('fanta_standings_points')}</div>
                      <div className="mt-0.5 text-2xl font-black text-slate-950">{row.totalPoints}</div>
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
              );
            })}
          </div>

          <div className="mt-5 hidden overflow-x-auto rounded-2xl border border-slate-200 md:block">
            <table className="w-full min-w-[840px] text-left text-sm">
              <thead className="bg-slate-50 text-xs font-black uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3 text-center">{t('pos')}</th>
                  <th className="px-4 py-3">{t('fanta_standings_team')}</th>
                  <th className="px-4 py-3 text-center">{t('fanta_standings_points')}</th>
                  <th className="px-4 py-3 text-center">{t('fanta_standings_goals')}</th>
                  <th className="px-4 py-3 text-center">{t('fanta_standings_blows')}</th>
                  <th className="px-4 py-3 text-center">{t('fanta_standings_wins')}</th>
                  <th className="px-4 py-3 text-center">{t('fanta_final_awards')}</th>
                  <th className="px-4 py-3 text-center">{t('fanta_standings_scia')}</th>
                  <th className="px-4 py-3 text-center">In gioco</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.standings.map((row) => {
                  const isMine = !!personalRow && row.teamId === personalRow.teamId;
                  return (
                    <tr
                      key={row.teamId}
                      role="button"
                      tabIndex={0}
                      onClick={() => openTeamDetail(row.teamId)}
                      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') openTeamDetail(row.teamId); }}
                      className={`cursor-pointer transition hover:bg-slate-50 ${isMine ? 'bg-beer-50/60' : 'bg-white'}`}
                    >
                      <td className="px-4 py-3 text-center font-black text-slate-700">#{row.rank}</td>
                      <td className="px-4 py-3 font-black text-slate-950">
                        <div className="flex items-center gap-2">
                          <span className="truncate">{row.teamName}</span>
                          {isMine && <span className="inline-flex shrink-0 rounded-md border border-beer-200 bg-beer-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-beer-700">{t('fanta_standings_mine_badge')}</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-center text-lg font-black text-slate-950">{row.totalPoints}</td>
                      <td className="px-4 py-3 text-center font-bold text-slate-600">{row.goals}</td>
                      <td className="px-4 py-3 text-center font-bold text-slate-600">{row.blows}</td>
                      <td className="px-4 py-3 text-center font-bold text-slate-600">{row.wins}</td>
                      <td className="px-4 py-3 text-center font-bold text-amber-700">{row.awardBonus}</td>
                      <td className="px-4 py-3 text-center font-bold text-indigo-700">{row.bonusScia}</td>
                      <td className="px-4 py-3 text-center font-bold text-slate-600">{row.playersInGame}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="rounded-[30px] border border-slate-200 bg-gradient-to-r from-slate-50 to-white p-5 shadow-sm md:p-7">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-amber-100 bg-amber-50 px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-amber-700">
              <Trophy className="h-3.5 w-3.5" />
              {t('fanta_history_detail_archived_badge')}
            </div>
            <h1 className="mt-3 text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">{data.edition.tournamentName}</h1>
            <div className="mt-1 text-sm font-bold text-slate-600">{data.edition.dateLabel}</div>
            <div className="mt-2 text-sm font-semibold leading-6 text-slate-600">
              {t('fanta_history_detail_archived_desc')}
            </div>
          </div>
          <button type="button" onClick={onBack} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-black text-slate-700 shadow-sm transition hover:bg-slate-50">
            <ArrowLeft className="h-4 w-4" />
            {t('fanta_history_detail_back')}
          </button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label={t('fanta_history_winner_label')} value={data.edition.winnerTeamName} hint={t('fanta_history_detail_winner_hint')} />
        <MetricCard label={t('fanta_history_detail_winning_score')} value={String(data.edition.winnerPoints)} hint={t('fanta_history_detail_final_points_hint')} />
        <MetricCard label={t('fanta_history_detail_registered_teams')} value={String(data.edition.teamsCount)} hint={t('fanta_history_detail_participants_hint')} />
        <MetricCard label={t('fanta_history_detail_top_players')} value={String(archivedPlayers.length)} hint={t('fanta_history_detail_highlight_players_hint')} />
      </div>

      {personalRow && (
        <div className="rounded-[26px] border-2 border-beer-200 bg-gradient-to-r from-beer-50/70 to-amber-50/50 p-5 shadow-sm md:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-2 rounded-full border border-beer-200 bg-white px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-beer-700">
                <Sparkles className="h-3.5 w-3.5" />
                {t('fanta_your_team')}
              </div>
              <div className="mt-3 text-2xl font-black tracking-tight text-slate-950 truncate">{personalRow.teamName}</div>
              <div className="mt-1 text-sm font-semibold text-slate-600">{t('fanta_standings_rank')} #{personalRow.rank} · {personalRow.totalPoints} {t('fanta_points_label')}</div>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center sm:grid-cols-5">
              <div className="rounded-2xl border border-slate-200 bg-white px-3 py-2 shadow-sm"><div className="text-[10px] font-black uppercase text-slate-500">{t('fanta_standings_goals')}</div><div className="mt-0.5 text-lg font-black text-slate-950">{personalRow.goals}</div></div>
              <div className="rounded-2xl border border-slate-200 bg-white px-3 py-2 shadow-sm"><div className="text-[10px] font-black uppercase text-slate-500">{t('fanta_standings_blows')}</div><div className="mt-0.5 text-lg font-black text-slate-950">{personalRow.blows}</div></div>
              <div className="rounded-2xl border border-slate-200 bg-white px-3 py-2 shadow-sm"><div className="text-[10px] font-black uppercase text-slate-500">{t('fanta_standings_wins')}</div><div className="mt-0.5 text-lg font-black text-slate-950">{personalRow.wins}</div></div>
              <div className="rounded-2xl border border-amber-100 bg-white px-3 py-2 shadow-sm"><div className="text-[10px] font-black uppercase text-amber-700">{t('fanta_final_awards')}</div><div className="mt-0.5 text-lg font-black text-amber-800">{personalRow.awardBonus}</div></div>
              <div className="rounded-2xl border border-indigo-100 bg-white px-3 py-2 shadow-sm"><div className="text-[10px] font-black uppercase text-indigo-600">{t('fanta_standings_scia')}</div><div className="mt-0.5 text-lg font-black text-indigo-700">{personalRow.bonusScia}</div></div>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(320px,0.9fr)]">
        <div className={panelClass}>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-xl font-black tracking-tight text-slate-950">{t('fanta_history_detail_final_standings')}</div>
            <button type="button" onClick={() => setDetailView('standings')} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-black text-slate-700 shadow-sm transition hover:bg-slate-50">
              Apri classifica
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-4 space-y-3 md:hidden">
            {data.standings.map((row) => {
              const isMine = !!personalRow && row.teamId === personalRow.teamId;
              return (
                <button
                  key={row.teamId}
                  type="button"
                  onClick={() => openTeamDetail(row.teamId)}
                  className={`w-full rounded-[22px] border p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${isMine ? 'border-beer-200 bg-beer-50/70' : 'border-slate-200 bg-white'}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-black ${row.rank === 1 ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}>#{row.rank}</span>
                        <div className="min-w-0">
                          <div className="truncate text-base font-black text-slate-950">{row.teamName}</div>
                          {isMine && <div className="mt-1 text-[10px] font-black uppercase tracking-wide text-beer-700">{t('fanta_standings_mine_badge')}</div>}
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-center shadow-sm">
                      <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">{t('fanta_standings_points')}</div>
                      <div className="mt-0.5 text-2xl font-black text-slate-950">{row.totalPoints}</div>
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
              );
            })}
          </div>
          <div className="mt-4 hidden overflow-x-auto rounded-2xl border border-slate-200 md:block">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="bg-slate-50 text-xs font-black uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3 text-center">{t('pos')}</th>
                  <th className="px-4 py-3">{t('fanta_standings_team')}</th>
                  <th className="px-4 py-3 text-center">{t('fanta_standings_points')}</th>
                  <th className="px-4 py-3 text-center">{t('fanta_standings_goals')}</th>
                  <th className="px-4 py-3 text-center">{t('fanta_standings_blows')}</th>
                  <th className="px-4 py-3 text-center">{t('fanta_standings_wins')}</th>
                  <th className="px-4 py-3 text-center">{t('fanta_final_awards')}</th>
                  <th className="px-4 py-3 text-center">{t('fanta_standings_scia')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.standings.map((row) => {
                  const isMine = !!personalRow && row.teamId === personalRow.teamId;
                  return (
                    <tr
                      key={row.teamId}
                      role="button"
                      tabIndex={0}
                      onClick={() => openTeamDetail(row.teamId)}
                      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') openTeamDetail(row.teamId); }}
                      className={`cursor-pointer transition hover:bg-slate-50 ${isMine ? 'bg-beer-50/60' : 'bg-white'}`}
                    >
                      <td className="px-4 py-3 text-center font-black text-slate-700">#{row.rank}</td>
                      <td className="px-4 py-3 font-black text-slate-950">
                        <div className="flex items-center gap-2">
                          <span className="truncate">{row.teamName}</span>
                          {isMine && <span className="inline-flex shrink-0 rounded-md border border-beer-200 bg-beer-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-beer-700">{t('fanta_standings_mine_badge')}</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-center text-lg font-black text-slate-950">{row.totalPoints}</td>
                      <td className="px-4 py-3 text-center font-bold text-slate-600">{row.goals}</td>
                      <td className="px-4 py-3 text-center font-bold text-slate-600">{row.blows}</td>
                      <td className="px-4 py-3 text-center font-bold text-slate-600">{row.wins}</td>
                      <td className="px-4 py-3 text-center font-bold text-amber-700">{row.awardBonus}</td>
                      <td className="px-4 py-3 text-center font-bold text-indigo-700">{row.bonusScia}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className={panelClass}>
          <div className="text-xl font-black tracking-tight text-slate-950">{t('fanta_history_detail_podium')}</div>
          <div className="mt-4 space-y-3">
            {podium.map((row) => (
              <button key={row.teamId} type="button" onClick={() => openTeamDetail(row.teamId)} className={`w-full rounded-[22px] border px-4 py-4 text-left transition hover:-translate-y-0.5 hover:shadow-md ${row.rank === 1 ? 'border-amber-200 bg-amber-50/70' : 'border-slate-200 bg-slate-50'}`}>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-base font-black text-slate-950">#{row.rank} · {row.teamName}</div>
                    <div className="mt-1 text-sm font-bold uppercase tracking-tight text-slate-500">{row.totalPoints} {t('fanta_points_label')}</div>
                  </div>
                  {row.rank === 1 ? <Trophy className="h-6 w-6 text-amber-500" /> : <Star className="h-5 w-5 text-slate-300" />}
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className={panelClass}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-xl font-black tracking-tight text-slate-950">Giocatori Fanta</div>
            <div className="mt-1 text-sm font-semibold text-slate-500">
              {playerListMode === 'top' ? 'I migliori giocatori della classifica archiviata.' : 'Classifica completa dei giocatori del torneo.'}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button type="button" onClick={() => setPlayerListMode('top')} className={`inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-black transition ${playerListMode === 'top' ? 'border-slate-900 bg-slate-900 text-white shadow-sm' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>
              <Trophy className="h-4 w-4" />
              {t('fanta_history_detail_top_players')}
            </button>
            <button type="button" onClick={() => setPlayerListMode('all')} className={`inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-black transition ${playerListMode === 'all' ? 'border-beer-500 bg-beer-500 text-white shadow-sm' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>
              <Target className="h-4 w-4" />
              Classifica giocatori
            </button>
          </div>
        </div>
        <div className="mt-4 space-y-3 md:hidden">
          {displayedPlayers.map((row) => (
            <button key={row.playerId} type="button" onClick={() => openPlayerDetail(row.playerId)} className="w-full rounded-[22px] border border-slate-200 bg-slate-50 px-4 py-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:bg-white hover:shadow-md">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-base font-black text-slate-950">#{row.rank} · {row.playerName}</div>
                  <div className="mt-1 truncate text-xs font-bold uppercase tracking-tight text-slate-500">{row.realTeamName}</div>
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs font-black text-slate-600">
                    <span className="inline-flex items-center gap-1"><Target className="h-3.5 w-3.5 text-slate-400" />{row.goals}</span>
                    <span className="inline-flex items-center gap-1"><Wind className="h-3.5 w-3.5 text-slate-400" />{row.blows}</span>
                    <span className="inline-flex items-center gap-1"><Trophy className="h-3.5 w-3.5 text-slate-400" />{row.wins}</span>
                    <span className="inline-flex items-center gap-1 text-amber-700" title={t('fanta_final_awards')}><Star className="h-3.5 w-3.5 text-amber-500" />{row.awardBonus}</span>
                    <span className="inline-flex items-center gap-1 text-indigo-700"><Zap className="h-3.5 w-3.5 text-indigo-500" />{row.bonusScia}</span>
                  </div>
                </div>
                <div className="shrink-0 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-center shadow-sm">
                  <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">{t('fanta_points_label')}</div>
                  <div className="mt-1 text-2xl font-black text-slate-950">{row.totalPoints}</div>
                </div>
              </div>
            </button>
          ))}
        </div>
        <div className="mt-4 hidden overflow-x-auto rounded-2xl border border-slate-200 md:block">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-black uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 text-center">{t('pos')}</th>
                <th className="px-4 py-3">Giocatore</th>
                <th className="px-4 py-3">Squadra reale</th>
                <th className="px-4 py-3 text-center">{t('fanta_standings_points')}</th>
                <th className="px-4 py-3 text-center">{t('fanta_standings_goals')}</th>
                <th className="px-4 py-3 text-center">{t('fanta_standings_blows')}</th>
                <th className="px-4 py-3 text-center">{t('fanta_standings_wins')}</th>
                <th className="px-4 py-3 text-center">{t('fanta_final_awards')}</th>
                <th className="px-4 py-3 text-center">{t('fanta_standings_scia')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {displayedPlayers.map((row) => (
                <tr
                  key={row.playerId}
                  role="button"
                  tabIndex={0}
                  onClick={() => openPlayerDetail(row.playerId)}
                  onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') openPlayerDetail(row.playerId); }}
                  className="cursor-pointer bg-white transition hover:bg-slate-50"
                >
                  <td className="px-4 py-3 text-center font-black text-slate-700">#{row.rank}</td>
                  <td className="px-4 py-3 font-black text-slate-950">{row.playerName}</td>
                  <td className="px-4 py-3 font-bold text-slate-600">{row.realTeamName}</td>
                  <td className="px-4 py-3 text-center text-lg font-black text-slate-950">{row.totalPoints}</td>
                  <td className="px-4 py-3 text-center font-bold text-slate-600">{row.goals}</td>
                  <td className="px-4 py-3 text-center font-bold text-slate-600">{row.blows}</td>
                  <td className="px-4 py-3 text-center font-bold text-slate-600">{row.wins}</td>
                  <td className="px-4 py-3 text-center font-bold text-amber-700">{row.awardBonus}</td>
                  <td className="px-4 py-3 text-center font-bold text-indigo-700">{row.bonusScia}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {displayedPlayers.length === 0 && (
          <div className="mt-4 rounded-[22px] border border-dashed border-slate-200 bg-slate-50 px-5 py-10 text-center text-sm font-bold text-slate-400">
            {t('fanta_history_detail_no_players')}
          </div>
        )}
      </div>
    </div>
  );
};
