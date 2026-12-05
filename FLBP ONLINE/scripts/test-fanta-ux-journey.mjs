import assert from 'node:assert/strict';

export async function auditFanta({page, go, shot, width}) {
  const button = name => page.getByRole('button',{name,exact:typeof name==='string'}).first();
  const tap = async name => button(name).click();
  const tab = name => page.getByRole('toolbar',{name:'FantaBeerpong'}).getByRole('button',{name,exact:true}).click();
  const waitText = name => page.getByText(name,{exact:true}).filter({visible:true}).first().waitFor();
  const simulate = ([action, arg]) => page.evaluate(async ([action,arg]) => {
    const {uxScenario} = await import('/tests/ui/fantaUxService.ts');
    uxScenario[action](arg);
  },[action,arg]);

  await go('guest');
  await button('Ok, ho capito').waitFor();
  await shot('pretorneo-avviso');
  await tap('Ok, ho capito');
  await tab('Rosa'); await waitText('Accesso richiesto'); await shot('ospite-rosa');
  await go('view=fanta');
  await button('Crea squadra').waitFor(); await shot('panoramica-pretorneo');
  await tab('Archivio'); await waitText('Nessuna edizione Fanta archiviata.'); await shot('storico-vuoto');
  await tab('Rosa'); await waitText('Nessuna squadra trovata'); await shot('rosa-vuota');
  await tap('Crea squadra'); await button('Inizia la selezione').waitFor(); await shot('creazione-introduzione');
  await tap('Inizia la selezione'); await waitText('Rosa provvisoria'); await shot('creazione-selezione-vuota');
  const names = ['Alba Ambra','Leo Ambra','Mia Rame','Lia Verde'];
  const row = name => page.getByRole('button',{name,exact:true}).last().locator('..').locator('..');
  for(const name of names) {
    await button(name).locator('..').locator('..').getByRole('button',{name:'Aggiungi',exact:true}).click();
  }
  await row(names[0]).getByRole('button',{name:'Capitano',exact:true}).click();
  await row(names[1]).getByRole('button',{name:'Difensore',exact:true}).click();
  console.log('Pulsanti ruolo / rimuovi',width, await row(names[0]).getByRole('button').evaluateAll(nodes=>nodes.map(el=>[el.textContent.trim(),Math.round(el.getBoundingClientRect().height),Math.round(el.getBoundingClientRect().width)])));
  await shot('creazione-ruoli'); assert(await button('Vai al riepilogo').isDisabled());
  await row(names[2]).getByRole('button',{name:'Difensore',exact:true}).click();
  await tap('Vai al riepilogo');
  await page.getByLabel('Nome della squadra').waitFor();
  assert.equal(await page.getByLabel('Nome della squadra').inputValue(),'La mia squadra');
  await shot('creazione-nome-predefinito');
  await page.getByLabel('Nome della squadra').fill('Fanta Aurora');
  await shot('creazione-riepilogo');
  await simulate(['failNextSave']); await tap('Conferma e Salva');
  await waitText('Connessione interrotta. Riprova.'); await shot('creazione-errore');
  await tap('Conferma e Salva'); await waitText('Squadra salvata con successo!'); await shot('creazione-salvata');
  await button('Modifica squadra').waitFor(); await shot('rosa-confermata');

  for(const [reason,label] of [['team_player_changed','sostituzione'],['team_removed','squadra-rimossa']]){
    await simulate(['substitute',reason]); await button('Ok').waitFor(); await shot('avviso-'+label);
    await tap('Ok');
  }
  await simulate(['advance','groups']);
  await tab('Hub'); await waitText('Coppa Prisma'); await shot('panoramica-gironi');
  await tab('Classifica'); await button(/Fanta Aurora/).waitFor(); await shot('squadre-gironi');
  const groupTeam = await button(/Fanta Aurora/).innerText();
  await tab('Giocatori'); await button(/Ada Ambra/).waitFor(); await shot('giocatori-gironi');
  const groupScore = await page.locator('main').innerText();
  await simulate(['advance','bracket']);
  await waitText('Eliminato'); await shot('giocatori-tabellone');
  assert.notEqual(await page.locator('main').innerText(),groupScore);
  await tap(/Mia Blu/); await page.getByRole('heading',{name:'Mia Blu',exact:true}).waitFor(); await shot('dettaglio-giocatore');
  await tap('Indietro');
  await tab('Classifica'); await button(/Fanta Aurora/).waitFor();
  if (width<768) assert.notEqual(await button(/Fanta Aurora/).innerText(),groupTeam);
  await shot('squadre-tabellone');
  await tap(/Fanta Aurora/); await page.getByRole('heading',{name:'Fanta Aurora',exact:true}).waitFor(); await shot('dettaglio-squadra');
  await tap('Indietro');
  await tab('Rosa'); await button('Modifica squadra').waitFor(); await shot('rosa-live');
  await tap('Modifica squadra'); await waitText('Mercato Bloccato'); await shot('mercato-chiuso');
  await tap(/torna al fanta/i);
  await tab('Regole'); await waitText('Punteggi ufficiali'); await shot('regole');

  await tab('Classifica'); await page.getByPlaceholder('Cerca una squadra Fanta').fill('Inesistente');
  await shot('squadre-ricerca-vuota');
  await tab('Giocatori'); await page.getByPlaceholder('Cerca un giocatore...').fill('Inesistente'); await shot('giocatori-ricerca-vuota');
  await simulate(['players','loading']); await waitText('Caricamento classifiche...'); await shot('giocatori-caricamento');
  await simulate(['players','error']); await waitText('Nessun giocatore trovato.');
  await page.getByPlaceholder('Cerca un giocatore...').fill('');
  await shot('giocatori-errore'); await simulate(['players','ok']);
  await simulate(['advance','awards']); await tap(/Ada Ambra/); await waitText('10'); await shot('premi-finali');
  await tap('Indietro');
  await simulate(['advance','archive']); await waitText('Torneo Fanta concluso'); await button(/Coppa Prisma/).waitFor(); await shot('storico-edizioni');
  await tap(/Coppa Prisma/); await button('Apri classifica').waitFor(); await shot('storico-dettaglio');
  await tap('Apri classifica'); await button(/Fanta Aurora/).waitFor(); await shot('storico-classifica');

  await go('view=fanta&empty');
  await tab('Classifica');
  if (width < 768) await waitText('Nessun giocatore trovato.');
  else {
    await page.locator('table:visible tbody').waitFor({state:'attached'});
    assert.equal(await page.locator('table:visible tbody tr').count(),0);
  }
  await shot('squadre-senza-iscritti');
  await tab('Rosa'); await tap('Crea squadra'); await tap('Inizia la selezione');
  await tap('Alba Ambra');
  if (await button('Vai al riepilogo').isVisible()) {
    await shot('creazione-tocco-nome');
    await tap(/torna al fanta/i); await tap(/torna al fanta/i);
    await page.getByRole('heading',{name:'Alba Ambra',exact:true}).waitFor(); await shot('creazione-dettaglio-ritardato');
  }
}
