# FantaBeerpong | Prova di usabilità del 30 novembre 2026

**Il torneo si completa a tutte e tre le larghezze.** Il primo intervento da valutare riguarda il tocco sul nome nel builder: la scheda del giocatore si apre quando si esce dalla creazione. Il secondo riguarda gli errori di lettura: con la ricerca vuota, un guasto della classifica giocatori viene presentato come assenza di giocatori.

## Metodo

Prova guidata con Playwright e Chromium a 375 × 844, 390 × 844 e 1440 × 960 px, lingua italiana, contesto browser nuovo per ciascuna larghezza. Si parte dall’Hub Fanta. Le schermate mostrano a pagina intera i componenti effettivi del modulo, compresi i suoi dialoghi. L’accesso dall’app è coperto separatamente da `npm run test:fanta-navigation`. Le valutazioni sono giudizi di ispezione: il test misura azioni e dimensioni, senza stimare i tempi di comprensione di una persona. [Indice delle 108 schermate](../screenshots/fanta-ux/README.md)

La base di confronto è `origin/main` al commit `c7e7c7a`. In questa revisione il nome si assegna nel riepilogo. La fixture sostituisce le letture Fanta, la sessione e il salvataggio con dati in memoria. Cambi di rosa, risultati e archiviazione arrivano dall’esterno della UI giocatore tramite eventi. Otto giocatori sintetici, quattro squadre reali simulate e due squadre Fanta disputano sei incontri di girone e una finale. Per provare l’avviso di rimozione, prima del tabellone la squadra Blu prende il posto della squadra Rame. Il test copre l’esperienza del giocatore; non misura il motore punteggi, la persistenza remota o i tempi della rete reale.

## Percorso osservato

Un tocco è l’attivazione di un controllo. Nel conteggio della creazione è incluso il tocco sul campo nome. Digitazione, scorrimenti e cambi di fase comandati dalla fixture sono esclusi. La sequenza dei controlli è la stessa alle tre larghezze.

| Fase e persona | Azioni | Esito osservato |
| --- | --- | --- |
| Pretorneo, ospite | 1 per chiudere l’avviso, 1 per aprire Rosa | «Accesso richiesto» spiega come accedere. Il primo avviso nomina il pretorneo e anticipa le sostituzioni. |
| Iscrizione, autenticato senza squadra | Da Rosa, 12 tocchi: Crea, Inizia, 4 aggiunte, 3 ruoli, riepilogo, campo nome, salva | La rosa diventa confermabile con quattro giocatori, un capitano e due difensori. Il salvataggio fallito lascia nome e rosa compilati. Il secondo tentativo richiede un solo tocco. |
| Pretorneo, giocatore con rosa | 1 conferma per ciascuno dei due avvisi | Alba Ambra diventa Ada Ambra. La rimozione di Coppe Rame sostituisce Mia Rame con Mia Blu. I nomi aggiornati ricompaiono nella rosa. |
| Gironi e tabellone | 1 tocco per cambiare classifica, 1 su una riga per il dettaglio | Fanta Aurora passa da 169 a 216 punti dopo la finale. Le schede distinguono giocatori in gioco ed eliminati. Il dettaglio di Mia Blu elenca i suoi contributi. |
| Fine torneo | 1 tocco su Ada Ambra in Giocatori | Il bonus finale vale 10 punti. Fanta Aurora chiude con 226. |
| Archivio | 1 tocco sull’edizione, 1 su Apri classifica | Lo storico si apre alla chiusura del torneo. L’edizione conserva partecipanti, podio, classifica e punteggi finali. |

## Valutazione delle sezioni

Scala da 1 (il compito non si completa) a 5 (il compito si completa e i passaggi sono chiari).

| Sezione | Voto | Motivazione |
| --- | ---: | --- |
| Panoramica | 4/5 | L’avviso iniziale identifica il pretorneo. Le azioni per iniziare sono raggiungibili dall’Hub. |
| La mia squadra | 3/5 | Ospite e giocatore senza squadra ricevono indicazioni diverse e pertinenti. A torneo iniziato il pulsante di modifica porta a un mercato chiuso. |
| Classifica squadre | 3/5 | Posizione e totale sono ben leggibili. La carta mobile omette tre campi della tabella e lo stato vuoto è ambiguo. |
| Classifica giocatori | 3/5 | Punti, stato e filtri aiutano a trovare gli eliminati. L’errore di lettura appare come una ricerca senza risultati. |
| Regole | 4/5 | La spiegazione di capitano, difensori e bonus distingue i moltiplicatori dai premi fissi. Su telefono occorre scorrere diverse sezioni. |
| Storico | 4/5 | Archivio vuoto, edizione conclusa e dettaglio finale sono distinguibili. Dal riepilogo serve un altro tocco per aprire la classifica dedicata. |
| Creazione squadra | 2/5 | Il controllo dei ruoli e il recupero del salvataggio funzionano. L’apertura differita del dettaglio, il nome precompilato e i contatori parziali ostacolano il primo ingresso. |
| Dettaglio squadra | 3/5 | Le componenti di punteggio spiegano il totale. I ruoli della rosa usano le etichette tecniche inglesi. |
| Dettaglio giocatore | 4/5 | Stato, totale, bonus finali e contributi partita sono leggibili anche a 375 px. |

## Problemi e correzioni proposte

Nessun problema bloccante nel percorso completo. Le proposte qui sotto sono in attesa della decisione di Marco.

| Gravità | Come riprodurre | Conseguenza per il giocatore | Correzione minima proposta |
| --- | --- | --- | --- |
| Alta | Da Rosa → Crea squadra → Inizia la selezione, toccare il nome Alba Ambra. Tornare indietro due volte. [Dopo il tocco](../screenshots/fanta-ux/creazione-tocco-nome-375.png) · [Dopo l’uscita](../screenshots/fanta-ux/creazione-dettaglio-ritardato-375.png) | Il tocco sembra ignorato. Uscendo compare il dettaglio richiesto in precedenza. | Aprire il dettaglio sopra il builder e, alla chiusura, ripristinare lo stesso passaggio e la selezione corrente. |
| Alta | Aprire Giocatori; sospendere la lettura, poi farla fallire e svuotare la ricerca. [Caricamento](../screenshots/fanta-ux/giocatori-caricamento-375.png) · [Errore](../screenshots/fanta-ux/giocatori-errore-375.png) | Lo spinner termina con «Nessun giocatore trovato». Chi gioca non sa che la classifica non è stata caricata. | Conservare uno stato di errore distinto, mostrare «Classifica non disponibile» e un pulsante Riprova. |
| Media | Scegliere quattro giocatori, assegnare un capitano e un solo difensore. [Ruoli](../screenshots/fanta-ux/creazione-ruoli-375.png) | La scritta «2 Difensore» resta fissa, anche quando il riepilogo è ancora disabilitato. Le istruzioni iniziali menzionano il difensore al singolare. | Mostrare Capitano 0/1–1/1 e Difensori 0/2–2/2; indicare «un capitano e due difensori» nell’introduzione. |
| Media | Completare i ruoli e aprire il riepilogo per la prima volta. [Nome precompilato](../screenshots/fanta-ux/creazione-nome-predefinito-375.png) | «La mia squadra» è già un valore valido. Si può confermare senza scegliere un nome riconoscibile in classifica. | Richiedere un nome nella schermata precedente alla selezione e riproporre quello salvato in modifica. |
| Media | Aprire Classifica dopo i gironi e confrontare la stessa squadra alle due larghezze. Ripetere in Giocatori. [Squadre mobile](../screenshots/fanta-ux/squadre-gironi-375.png) · [Squadre PC](../screenshots/fanta-ux/squadre-gironi-1440.png) · [Giocatori mobile](../screenshots/fanta-ux/giocatori-gironi-375.png) · [Giocatori PC](../screenshots/fanta-ux/giocatori-gironi-1440.png) | Nelle carte squadre mancano soffi, capitano e tendenza. Nelle carte giocatore manca il numero di selezioni per squadra che si vede nella tabella PC. Le intestazioni di ordinamento sono disponibili sul PC. | Aggiungere i dati mancanti in un dettaglio espandibile delle carte e un controllo mobile per l’ordinamento. |
| Media | Aprire La mia squadra durante il live e premere Modifica squadra. [Rosa live](../screenshots/fanta-ux/rosa-live-390.png) · [Mercato chiuso](../screenshots/fanta-ux/mercato-chiuso-390.png) | Solo dopo un tocco si apprende che il mercato è bloccato. | Sostituire il pulsante con l’indicazione del mercato chiuso quando la registrazione è conclusa. |
| Media | Aprire il builder a 375 o 390 px, aggiungere un giocatore e ispezionare i due pulsanti ruolo e quello di rimozione. [Pulsanti](../screenshots/fanta-ux/creazione-ruoli-390.png) | I pulsanti ruolo sono alti 29 px; la rimozione misura 32 × 32 px e mostra solo una freccia. | Ampliare le aree attive a circa 44 px e dare alla rimozione un nome accessibile che includa il giocatore. |
| Bassa | Aprire Classifica senza squadre Fanta iscritte, o cercare un nome inesistente. [Mobile](../screenshots/fanta-ux/squadre-senza-iscritti-375.png) · [PC](../screenshots/fanta-ux/squadre-senza-iscritti-1440.png) | Sul telefono si legge «Nessun giocatore trovato» nella classifica squadre. Sul PC restano solo le intestazioni. | Distinguere «Nessuna squadra iscritta» e «Nessuna squadra corrisponde alla ricerca» su entrambe le larghezze. |
| Bassa | Aprire Classifica → Fanta Aurora e scorrere fino alla rosa. [Ruoli nel dettaglio](../screenshots/fanta-ux/dettaglio-squadra-390.png) | CAPTAIN, DEFENDER e STARTER interrompono l’interfaccia italiana. | Riutilizzare le tre traduzioni già presenti nella scheda della rosa. |

## Caricamento, errori e limiti

Il test ha sospeso e sbloccato una lettura, provocato un errore della classifica e interrotto un salvataggio prima del tentativo riuscito. A tutte e tre le larghezze si sono registrate zero eccezioni della pagina, zero `console.error` e zero richieste fuori origine. L’avviso in console «Classifica giocatori Fanta non disponibile» corrisponde al guasto iniettato. Gli esiti valgono per Chromium alle larghezze provate. La simulazione non misura l’uso della tastiera su un telefono fisico, l’esperienza con lettore di schermo o la latenza di produzione.

## Classifiche pubbliche a 375 px

| Classifica | Prima su main | Dopo sul branch |
| --- | --- | --- |
| Storica | Lista con il valore di Ordina per, nome, posizione, gare e titoli. | La tabella predefinita ha 8 colonne: posizione, giocatore, gare, canestri, soffi, due medie e percentuale vittorie. Un solo valore riapre la lista originale. |
| Marcatori del torneo live | Tabella a 9 colonne, compresa la squadra. Posizione e nome scorrono via. Nessuna vista a un solo valore. | Stesse 9 colonne con posizione e nome fissi. Un solo valore segue il criterio scelto, con nome e squadra. |
| Marcatori del torneo archiviato | Stessa tabella a 9 colonne del torneo live. | Stessi controlli e comportamento del live. La preferenza segue il passaggio dalla storica al live e all’archivio. |

Il commit `ad0cd2b` rese visibili le due tabelle sotto `sm`. Il commit `6a0bbb8` introdusse la lista a valore singolo nella storica. I dettagli torneo continuano a usare lo stesso `TournamentLeaderboard` con variante `page`. In entrambe le viste il tocco apre il profilo. Le sei colonne statistiche della tabella conservano l’ordinamento del desktop.

Nei gironi sono visibili, anche tramite scorrimento, tutte le undici intestazioni del PC: posizione, squadra, P, V, S, CF, CS, ΔC, SF, SS e ΔS. Le prove hanno usato il dettaglio pubblico sia live sia archiviato. A 1440 px, a parità di dati e orologio, ciascun PNG delle tre classifiche dopo la modifica ha lo stesso hash SHA-256 del corrispondente PNG prima della modifica. [Confronti prima/dopo e gironi](../screenshots/classifiche-mobile/README.md)

## Ripetere la prova

Da `FLBP ONLINE`, impostare `FLBP_PLAYWRIGHT_MODULE` e, se necessario, `FLBP_BROWSER_EXECUTABLE`. Eseguire `node scripts/test-fanta-ux.mjs prima`, `node scripts/test-fanta-ux.mjs dopo` e `node scripts/test-fanta-ux.mjs fanta`. Il runner usa un server Vite su loopback, un contesto pulito per ogni larghezza e blocca le richieste fuori origine. La modalità prima legge da Git i componenti e gli stili del commit di riferimento. Le tre modalità riscrivono i rispettivi PNG.

**Decisioni di Marco.** Stabilire quali correzioni Fanta portare avanti e se riportare la modifica alle classifiche in `FLBP LOCALE`, dove sono presenti i componenti corrispondenti.
