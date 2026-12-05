import React from 'react';
import { createRoot } from 'react-dom/client';
import { FantaBeerpong } from '../../components/FantaBeerpong';
import { Leaderboard } from '../../components/Leaderboard';
import { PublicTournamentDetail } from '../../components/PublicTournamentDetail';
import { coerceAppState } from '../../services/storageService';
import { teams, tournament, matches } from './fantaUxTournament';
import { readPlayerPresenceSnapshot } from './fantaUxService';
import '../../styles.css';

const view = new URLSearchParams(location.search).get('view');
const live = view === 'live';
const state = coerceAppState(live ? { teams, tournament, matches } : { tournamentHistory: [tournament] });
const back = () => history.back();

createRoot(document.getElementById('root')!).render(
  view === 'player_area' ? <h1>Area Giocatore fixture</h1> :
  view === 'storica' ? <Leaderboard stateOverride={state} /> :
  view === 'archivio' || live ? <PublicTournamentDetail initialData={tournament} initialMatches={matches} teams={teams}
    isLive={live} publicState={state} onBack={back} logo="" hallOfFame={[]} /> : <FantaBeerpong
      playerSession={readPlayerPresenceSnapshot()} onSignIn={() => location.assign('?view=player_area')} onBack={back} />
);
