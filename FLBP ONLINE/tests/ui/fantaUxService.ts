import { dictionary } from '../../services/i18n/it';
import type { FantaLineupSlot, FantaRosterRole, FantaRosterChangeNotice } from '../../services/fantabeerpong/types';
import { matches, teams, tournament } from './fantaUxTournament';

const t = (key: string) => dictionary[key] ?? key;
export const useTranslation = () => ({t, language: 'it'});
export const FANTA_APP_CHANGE_EVENT = 'flbp-fanta-change';
export const PLAYER_APP_CHANGE_EVENT = 'flbp-player-preview-change';
export const PLAYER_PRESENCE_KEY = 'flbp_player_presence_v1';
export const emitFantaAppChange = () => window.dispatchEvent(new Event(FANTA_APP_CHANGE_EVENT));
export const invalidateFantaConfigCache = () => {};
const params = new URLSearchParams(location.search);
const account = { accountId: 'prisma-user', mode: 'live' } as const;
export const readPlayerPresenceSnapshot = () => params.has('guest') ? null : account;

type Phase = 'pre' | 'groups' | 'bracket' | 'awards' | 'archive';
type Slot = {player_id: string; role: FantaRosterRole};
type Squad = {team: {id: string; name: string; user_id: string}; roster: Slot[]};
let phase: Phase = 'pre';
let saved: Squad | null = null;
let notices: FantaRosterChangeNotice[] = [];
let replaced = false;
let removed = false;
let failSave = false;
let playerRead: 'ok' | 'error' | 'loading' = 'ok';
let resume: (() => void) | undefined;

export const uxScenario = {
  advance(next: Phase) { phase = next; emitFantaAppChange(); },
  substitute(reason: 'team_player_changed' | 'team_removed') {
    const playerChange = reason === 'team_player_changed';
    const oldName = playerChange ? 'Alba Ambra' : 'Mia Rame';
    const newName = playerChange ? 'Ada Ambra' : 'Mia Blu';
    if (!saved?.roster.some(slot => slot.player_id === oldName)) throw new Error('Rosa sintetica non preparata');
    saved.roster = saved.roster.map(slot => slot.player_id === oldName ? {...slot, player_id: newName} : slot);
    if (playerChange) replaced = true; else removed = true;
    notices.push({id: reason, oldPlayerName: oldName, newPlayerName: newName, reason});
    emitFantaAppChange();
  },
  failNextSave() { failSave = true; },
  players(mode: typeof playerRead) { playerRead = mode; resume?.(); emitFantaAppChange(); },
};
export const fetchFantaConfig = async () => ({activeTournamentId: tournament.id, activeTournamentName: tournament.name,
  fantaEnabled: true, isPreTournament: phase === 'pre', registrationOpen: phase === 'pre',
  tournamentStarted: phase !== 'pre', isLockActive: phase !== 'pre', lockReason: phase === 'archive' ? 'tournament_archived' : null,
});
export const fetchPendingFantaRosterChangeNotices = async () => [...notices];
export const markFantaRosterChangeNoticesSeen = async (ids: string[]) => {notices = notices.filter(row => !ids.includes(row.id)); return true;};
const pool = () => teams.map(team => ({
  id: team.id === 'blu' && !removed ? 'rame' : team.id,
  teamName: team.id === 'blu' && !removed ? 'Coppe Rame' : team.name,
  players: [team.player1, team.player2!].map(name => {
    const playerName = !replaced && name === 'Ada Ambra' ? 'Alba Ambra' : !removed && team.id === 'blu' ? name.replace('Blu', 'Rame') : name;
    return {id: playerName, playerName, status: 'live', trend: 'steady', note: '',
      realTeamName: team.id === 'blu' && !removed ? 'Coppe Rame' : team.name};
  }),
}));
export const fetchFantaTournamentTeams = async () => pool();
export const fetchUserFantaTeam = async () => saved;
export const fetchFantaTeamById = async () => saved;
export const saveFantaTeamWithResult = async (user: string, name: string, lineup: FantaLineupSlot[]) => {
  if (failSave) { failSave = false; return {ok:false, message:'Connessione interrotta. Riprova.'}; }
  saved = {team:{id:'aurora', name, user_id:user}, roster:lineup.map(slot => ({player_id:slot.player.id, role:slot.role}))};
  return {ok:true, teamId:'aurora'};
};
const other: Squad = {team:{id:'zenit', name:'Fanta Zenit', user_id:'altro'}, roster:[
  {player_id:'Lia Verde',role:'captain'}, {player_id:'Max Verde',role:'defender'},
  {player_id:'Eva Corallo',role:'defender'}, {player_id:'Noè Corallo',role:'starter'},
]};
const squads = () => saved ? [saved, other] : params.has('empty') ? [] : [other];
const played = () => phase === 'pre' ? [] : phase === 'groups' ? matches.slice(0, 6) : matches;
export const fantaRealPlayerKey = (id: string, team?: string) => team ? id + '::team:' + team : id;
export const splitFantaRealPlayerKey = (key: string) => {const [playerId,realTeamId] = key.split('::team:'); return {playerId,realTeamId};};
function points(name: string, role?: FantaRosterRole) {
  const team = pool().find(team => team.players.some(player => player.id === name));
  const results = played().filter(match => match.teamAId === team?.id || match.teamBId === team?.id);
  const stats = results.flatMap(match => match.stats || []).filter(stat => stat.playerName === name);
  const goals = stats.reduce((sum,row) => sum + row.canestri,0);
  const blows = stats.reduce((sum,row) => sum + row.soffi,0);
  const wins = results.filter(match => (match.scoreA > match.scoreB ? match.teamAId : match.teamBId) === team?.id).length;
  const eliminated = phase !== 'pre' && phase !== 'groups' && team?.id !== 'ambra';
  const award = (phase === 'awards' || phase === 'archive') && name === 'Ada Ambra' ? 10 : 0;
  const fromGoals = goals * (role === 'captain' ? 2 : 1);
  const fromBlows = blows * (role === 'captain' || role === 'defender' ? 4 : 2);
  return {player_id:name, player_key:fantaRealPlayerKey(name,team?.id), player_name:name, real_team_name:team?.teamName,
    real_team_id:team?.id, role, raw_goals:goals, raw_blows:blows, raw_wins:wins, points_from_goals:fromGoals,
    points_from_blows:fromBlows, points_from_wins:wins*7, points_from_awards:award, bonus_scia:0,
    total_points:fromGoals + fromBlows + wins*7 + award, status:eliminated ? 'eliminated' : 'live',
    eliminated_by_team_name:eliminated ? 'Coppe Ambra' : null, selected_by_teams:squads().filter(s => s.roster.some(slot => slot.player_id === name)).length};
}
const squadRows = (squad: Squad) => squad.roster.map(slot => ({...points(slot.player_id,slot.role),team_name:squad.team.name,owner_name:'Allenatore demo'}));
export const fetchFantaTeamDetail = async (id: string) => {const squad = squads().find(s => s.team.id === id); return squad ? squadRows(squad) : [];};
function standings() {
  return squads().map(squad => {
    const rows = squadRows(squad);
    const sum = (field: 'total_points'|'points_from_goals'|'points_from_blows'|'points_from_wins'|'points_from_awards') => rows.reduce((v,r) => v+r[field],0);
    return {team_id:squad.team.id, team_name:squad.team.name, user_id:squad.team.user_id, total_points:sum('total_points'),
      points_from_goals:sum('points_from_goals'), points_from_blows:sum('points_from_blows'), points_from_wins:sum('points_from_wins'),
      points_from_awards:sum('points_from_awards'), players_in_game:rows.filter(r=>r.status==='live').length,
      captain_name:rows.find(r=>r.role==='captain')?.player_name, defenders_count:2};
  }).sort((a,b)=>b.total_points-a.total_points || a.team_name.localeCompare(b.team_name));
}
export const fetchFantaStandings = async () => standings();
const players = () => pool().flatMap(team => team.players.map(p => points(p.id))).sort((a,b)=>b.total_points-a.total_points);
export const fetchFantaPlayerStandings = async () => {
  if (playerRead === 'loading') await new Promise<void>(resolve => {resume = resolve;});
  if (playerRead === 'error') throw new Error('Lettura sintetica interrotta');
  return players();
};
export const fetchFantaPlayerContributions = async (key: string) => played().flatMap(m =>
  (m.stats || []).filter(s => s.playerName === splitFantaRealPlayerKey(key).playerId).map(s => ({...s,
    id:[m.id,s.teamId,s.playerName].join('-'), match_id:m.id, team_name:teams.find(team=>team.id===s.teamId)?.name,
    opponent_team_name:teams.find(team=>team.id===(s.teamId===m.teamAId ? m.teamBId : m.teamAId))?.name,
    tournament_matches:{round_name:m.phase === 'groups' ? 'Girone A' : 'Finale', score_a:m.scoreA,score_b:m.scoreB}})));
const edition = () => ({tournamentId:tournament.id, tournamentName:tournament.name, dateLabel:'20/11/2026',
  winnerTeamName:standings()[0].team_name,winnerPoints:standings()[0].total_points, teamsCount:squads().length});
export const fetchFantaArchivedEditions = async () => phase === 'archive' ? [edition()] : [];
export const fetchFantaArchivedEditionDetail = async () => ({
  edition:edition(), standings:standings().map((r,i) => ({rank:i+1, teamId:r.team_id,teamName:r.team_name, userId:r.user_id,
    totalPoints:r.total_points, goals:r.points_from_goals, blows:r.points_from_blows, wins:r.points_from_wins,
    awardBonus:r.points_from_awards,bonusScia:0,playersInGame:r.players_in_game})),
  topPlayers:players().map((r,i)=>({rank:i+1,playerId:r.player_key,playerName:r.player_name,realTeamName:r.real_team_name,totalPoints:r.total_points,
    goals:r.points_from_goals,blows:r.points_from_blows,wins:r.points_from_wins,awardBonus:r.points_from_awards,bonusScia:0})),
  teamPlayers:squads().flatMap(squad=>squadRows(squad).map(r=>({teamId:squad.team.id, playerId:r.player_key,playerName:r.player_name,realTeamName:r.real_team_name,
    totalPoints:r.total_points,goals:r.points_from_goals,blows:r.points_from_blows,wins:r.points_from_wins,awardBonus:r.points_from_awards,bonusScia:0,role:r.role,status:r.status}))),
});
