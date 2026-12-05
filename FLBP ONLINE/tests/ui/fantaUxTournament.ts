import type { Match, Team, TournamentData } from '../../types';

export const teams: Team[] = [
  { id: 'ambra', name: 'Coppe Ambra', player1: 'Ada Ambra', player2: 'Leo Ambra' },
  { id: 'blu', name: 'Coppe Blu', player1: 'Mia Blu', player2: 'Teo Blu' },
  { id: 'corallo', name: 'Coppe Corallo', player1: 'Eva Corallo', player2: 'Noè Corallo' },
  { id: 'verde', name: 'Coppe Verdi', player1: 'Lia Verde', player2: 'Max Verde' },
];
function match(index: number, a: Team, b: Team, scoreA: number, scoreB: number, phase: 'groups' | 'bracket'): Match {
  const stats = [[a, scoreA], [b, scoreB]] as const;
  return { id: 'm' + index, code: (phase === 'groups' ? 'G' : 'F') + index, phase, groupName: 'Gruppo A',
    teamAId: a.id, teamBId: b.id, scoreA, scoreB, played: true, status: 'finished',
    stats: stats.flatMap(([team, score]) => [
      { teamId: team.id, playerName: team.player1, canestri: Math.ceil(score / 2), soffi: index % 3 },
      { teamId: team.id, playerName: team.player2!, canestri: Math.floor(score / 2), soffi: (index + 1) % 3 },
    ]),
  };
}
export const matches: Match[] = [
  match(1, teams[0], teams[1], 10, 7, 'groups'), match(2, teams[2], teams[3], 8, 10, 'groups'),
  match(3, teams[0], teams[2], 10, 6, 'groups'), match(4, teams[1], teams[3], 9, 10, 'groups'),
  match(5, teams[0], teams[3], 8, 10, 'groups'), match(6, teams[1], teams[2], 10, 7, 'groups'),
  match(7, teams[0], teams[3], 10, 8, 'bracket'),
];
export const tournament: TournamentData = {
  id: 'coppa-prisma', name: 'Coppa Prisma', startDate: '2026-11-20', type: 'groups_elimination',
  teams, matches, groups: [{id: 'g1', name: 'Gruppo A', teams}], rounds: [[matches[6]]], config: {advancingPerGroup: 2},
};
