import React from 'react';
import { createRoot } from 'react-dom/client';
import { AccountsSubTab } from '../../components/admin/tabs/data/AccountsSubTab';
import { coerceAppState } from '../../services/storageService';
import { dictionary } from '../../services/i18n/it';
import '../../styles.css';

function Fixture() {
  const [state, setState] = React.useState(() => coerceAppState({
    integrationsScorers: [{ id: 'storico', name: 'Quarzo Lea', birthDate: '2000-02-02', games: 3, points: 6, soffi: 2 }],
    playerAliases: { vecchia: 'storico_prisma_2000-01-01' },
  }));
  return <AccountsSubTab state={state} setState={setState} t={key => dictionary[key] || key} />;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
