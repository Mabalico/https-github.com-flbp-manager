# FLBP Server Locale

Server Windows per il data plane critico del torneo. Serve la stessa build React di `FLBP ONLINE`, conserva lo stato in SQLite/WAL e coordina con Supabase quale nodo può scrivere.

## Garanzie implementate

- commit SQLite atomico con `journal_mode=WAL` e `synchronous=FULL`;
- versione monotona e `operationId` idempotente per ogni scrittura;
- `baseVersion` obbligatoria e privata dell'istanza che ha realmente caricato lo stato: una scheda stale riceve `409` e non può cancellare referti più recenti;
- lease Admin SQLite persistente (heartbeat 25 s, scadenza 90 s): una sola finestra scrive, le altre sono read-only e il takeover è sempre esplicito;
- storico completo locale di ogni snapshot;
- outbox append-only, ritentata senza duplicare operazioni; timeout e backoff esponenziale impediscono a una Supabase lenta o satura di bloccare indefinitamente il worker o generare una raffica di retry;
- patch per singola partita con protezione anti-regressione del referto;
- epoch di leadership e heartbeat Supabase;
- attivazione compare-and-switch: versione, contenuto, journal ed epoch cloud devono essere ancora identici allo snapshot scaricato;
- nessun fallback automatico scrivibile subito dopo il crash del PC: si entra in `recovery` per evitare split-brain; il sito riprende il controllo da solo soltanto dopo 12 ore di silenzio del PC (vedi "Chiusura dimenticata");
- backup cloud dopo 5 minuti senza modifiche e chiusura automatica della modalità locale dopo 6 ore senza modifiche;
- backup completo dello snapshot privato/pubblico in una sola transazione Supabase ogni 30 minuti, solo se lo stato è cambiato dall'ultima copia verificata, e alla disattivazione;
- dopo un'archiviazione, o un'altra modifica fuori dal live (archivio, Albo d'oro, marcatori), journal e backup completo partono dopo circa 5 secondi (`FLBP_ARCHIVE_BACKUP_DELAY_MS`), al massimo una volta al minuto (`FLBP_ARCHIVE_BACKUP_MIN_INTERVAL_MS`) e con al massimo 5 tentativi (`FLBP_ARCHIVE_BACKUP_MAX_ATTEMPTS`): Tornei passati, Albo d'oro e Classifica Storica del sito leggono lo snapshot pubblico completo. I referti non lo fanno partire e i backup completi non si sovrappongono;
- replica SQLite compatta e facoltativa su un secondo disco/USB: quando il disco è collegato la risposta al commit arriva dopo la copia; se manca o la copia fallisce il salvataggio prosegue, il pannello lo segnala e la copia riprende appena il disco torna. Con `FLBP_REQUIRE_SECONDARY_BACKUP=1` la replica torna obbligatoria e senza disco i salvataggi vengono rifiutati; lo storico versionato resta nel DB primario e non viene ricopiato a ogni referto;
- disattivazione in draining persistente: backup finale e ritorno al cloud sono una singola RPC atomica e ritentabile;
- journal in piccoli batch quando Internet è disponibile: la prima modifica dopo una pausa parte dopo circa 5 secondi, le successive al massimo una volta ogni 2 minuti (`FLBP_OUTBOX_FLUSH_INTERVAL_MS`, minimo 120000); un batch pieno (25 operazioni o 512 KiB) parte subito;
- heartbeat Supabase non sovrapposti: una risposta lenta viene condivisa fra i timer concorrenti e gli errori attivano un backoff progressivo fino a 60 secondi, evitando raffiche durante l'esaurimento Disk I/O;
- mirror live pubblico compatto accodato dopo ogni commit: la prima modifica dopo una pausa parte dopo circa 1 secondo, le successive al massimo una volta ogni 2 minuti (`FLBP_PUBLIC_LIVE_INTERVAL_MS`, minimo 120000; valori più bassi, anche nei vecchi `.env`, salgono a 2 minuti). Il sito pubblico rilegge comunque ogni 2 minuti circa, quindi un risultato compare online di solito entro 1–2 minuti e al massimo in circa 4 minuti e mezzo. TV, Admin e arbitri sul PC restano immediati e la conferma del salvataggio locale non attende mai Supabase;
- append remoto transazionale: SQLite elimina una voce dall'outbox solo quando Supabase conferma tutte le versioni, senza collisioni o buchi nel journal;
- drain continuo dell'outbox: una commit arrivata durante un upload viene inviata nello stesso ciclo, senza attendere il backup periodico;
- sessione Admin automatica esclusivamente dal loopback del PC server: il master token non viene esposto alla web app remota;
- checkpoint browser confermato prima del push e salvataggi Admin serializzati: una risposta vecchia non può cancellare la modifica successiva;
- fallback browser completo: se `localStorage` è pieno, la bozza confermata in IndexedDB viene riletta automaticamente al reload con la propria base di concorrenza;
- bozze browser separate per workspace, finestra e operationId; una conferma chiude soltanto la propria operazione e un conflitto offre ricarica/riconciliazione o export JSON;
- scritture Admin cloud idempotenti tramite `operationId`: un retry dopo risposta persa non crea una seconda versione e un'operazione già superata non può sovrascrivere il DB;
- commit Admin unico per snapshot privato e pubblico, propagato entro circa un secondo alle TV aperte dal PC/LAN;
- nessuna ricostruzione normalizzata completa all'avvio o ai backup periodici: i referti usano upsert per singola partita, le modifiche estranee al torneo non toccano le tabelle torneo e il rebuild completo avviene soltanto per archivio/fallback o prima del ritorno cloud.
- riconciliazione idempotente delle transizioni ambigue all'avvio, con verifica di nodo, epoch, versione e operationId e blocco fail-closed se Supabase non è raggiungibile;
- richieste POST solo JSON, rate limiting per sessioni/autenticazioni/controlli/scritture e pulizia periodica delle sessioni scadute;
- retention dopo backup verificato: almeno 2.000 versioni e tutte quelle degli ultimi 90 giorni, senza eliminare stato corrente o dipendenze dell'outbox.

Le richieste con `Host` o URL malformati ricevono HTTP 400 senza interrompere il processo. Il test `test/malformedHttp.test.mjs`, incluso in `npm test`, invia richieste HTTP grezze a un processo temporaneo isolato e verifica che `/health` continui a rispondere dopo ciascun errore.

## Prima configurazione

1. Applicare in ordine tutte le migration fino a `20260811000500_local_reconcile_and_retention.sql` inclusa.
2. Eseguire `Installa FLBP Server.cmd`: verifica Node.js 24, genera la build web, avvia la configurazione, compila l'app Windows e crea **FLBP Manager Locale** sul Desktop.
3. Facoltativo ma consigliato: collegare un solo USB/SSD non di sistema. La configurazione lo rileva, crea `FLBP Backup` come replica facoltativa e limita via NTFS `.env`, database e backup all'utente corrente e `SYSTEM`. Senza disco la configurazione prosegue senza replica.
4. Durante la configurazione inserire URL Supabase e Secret key server. Il tunnel resta disabilitato: Admin e TV restano sul PC/LAN, mentre il sito Internet legge il mirror Supabase.
5. Avviare il collegamento **FLBP Manager Locale**. Si apre una vera finestra Windows senza schede o barra degli indirizzi; il server viene avviato in background se non è già attivo.
6. Nel pannello locale premere **Attiva modalità locale**. Solo dopo download iniziale, replica esterna verificata e acquisizione dell'epoch Supabase il server diventa primario.
7. Facoltativo ma consigliato sul PC del torneo: eseguire `Installa avvio automatico.cmd`. Il task Windows riavvia il processo al login e conserva l’output in `logs/server.log`.
8. Prima del torneo eseguire `Verifica prontezza FLBP Server.cmd`: controlla build, SQLite, replica fisica, snapshot Supabase, autorità di scrittura, origine delle letture pubbliche, epoch, lease, riconciliazione e retention senza modificare dati.

Per cambiare soltanto il disco USB/SSD senza rigenerare token o credenziali, eseguire `Configura backup secondario.cmd`, scegliere il nuovo volume e riavviare il server. La procedura aggiorna esclusivamente il percorso della replica e riapplica le ACL. Lanciata senza alcun disco collegato, rende facoltativa la replica già configurata (`FLBP_REQUIRE_SECONDARY_BACKUP=0`). Per renderla obbligatoria eseguire lo script PowerShell con `-Required`.

La Secret key resta nel file locale `.env`, escluso da Git. Non va mai inserita in Cloudflare Pages o nel browser. È supportata anche la precedente `service_role`, ma per nuove installazioni usare una `sb_secret_...` dedicata al server locale.

## App Windows

L'app viene compilata in `windows-app/publish` e usa il runtime Evergreen WebView2 installato in Windows. Non apre Chrome, Edge, Avast o un altro browser esterno. La barra nativa permette di passare tra **Pannello** e **FLBP Manager**, tornare indietro e aggiornare la pagina. L'ultima schermata locale e, nell'Admin, la macro-sezione/tab corrente vengono ricordate sul PC senza salvare credenziali in `localStorage`: un riavvio del server o di WebView2 mostra uno stato di attesa, attiva retry progressivi e riapre la stessa area invece di riportare l'operatore alla home. Se il watchdog è installato, anche l'app avvia quel medesimo task invece di creare un secondo processo concorrente.

Quando FLBP Manager apre una vista TV/tabellone tramite `window.open()`, l'app crea una finestra **FLBP Proiezione** separata e senza la barra comandi del Manager. Spostarla sul monitor o proiettore desiderato, quindi premere **F11** per attivare lo schermo intero nativo senza barra del titolo; premere nuovamente **F11** per tornare alla finestra normale. La finestra Admin principale rimane aperta e indipendente sul monitor dell'operatore.

Per rigenerare soltanto l'eseguibile e i collegamenti Desktop, avviare `Compila app Windows.cmd`. Chiudere la finestra dell'app non arresta il server e non disattiva il database locale: per concludere il torneo usare sempre **Chiudi modalità locale** dal pannello, così viene completato il backup finale su Supabase.

## Spegnimento corretto

Premere **Chiudi modalità locale** nel pannello. Il server:

1. esegue il backup atomico finale;
2. verifica di possedere ancora lo stesso epoch;
3. riporta il coordinatore in modalità cloud;
4. passa in standby.

Dal primo istante della procedura il server rifiuta nuove scritture. Se la chiamata fallisce o la risposta viene persa, resta in `draining` anche dopo un riavvio e la stessa disattivazione può essere ritentata in sicurezza. SQLite torna in standby solo dopo la conferma di Supabase; questo impedisce una finestra in cui entrambi i database risultino scrivibili.

## Chiusura dimenticata

Se nessuno preme **Chiudi modalità locale**, tre meccanismi evitano che l'Admin online resti bloccato:

1. **Backup dopo una pausa.** Dopo 5 minuti senza modifiche (`FLBP_IDLE_BACKUP_MS`) il server copia lo stato completo su Supabase, se non l'aveva già fatto per quella versione. Un PC spento dopo una pausa non ha quindi modifiche rimaste solo sul disco.
2. **Chiusura automatica con il PC acceso.** Dopo 6 ore senza modifiche (`FLBP_AUTO_DEACTIVATE_IDLE_MS`, `0` disattiva) il server esegue da solo la normale chiusura della modalità locale. Se Supabase non risponde, riprova ogni 15 minuti (`FLBP_AUTO_DEACTIVATE_RETRY_MS`). Il pannello mostra l'orario previsto in **Chiusura automatica**.
3. **Ritorno al sito con il PC spento.** Quando la lease del PC è scaduta da almeno 12 ore, il primo Admin che apre il sito riprende il controllo automaticamente, purché lo snapshot cloud contenga già tutte le operazioni del journal. Se ne mancano, la finestra **Sola lettura** spiega quante sono e chiede una conferma esplicita prima di riprendere il controllo perdendole. L'epoch avanza: se il PC si riaccende, Supabase rifiuta il suo heartbeat e il server passa in standby.

Prima delle 12 ore la finestra **Sola lettura** dell'Admin online indica da quando il PC non risponde e l'orario di sblocco. Per sbloccare subito basta riaccendere il PC e premere **Chiudi modalità locale**.

## Crash, Internet assente e spegnimento PC

- Internet assente: SQLite continua a ricevere referti; l’outbox resta sul disco e riparte al ritorno della rete.
- Browser chiuso: IndexedDB conserva i checkpoint completi; lo storage sincrono contiene soltanto il puntatore della singola finestra e non parte alcun export di rete durante `pagehide`.
- Processo terminato o PC riavviato: WAL e outbox vengono riaperti senza scartare operazioni.
- Il task pianificato usa un host nascosto e inserisce Node in un Windows Job `kill-on-close`: arresto e riavvio chiudono anche il processo reale senza console visibili né figli orfani. Node scrive sempre un log persistente e ruotato in `logs/server.log`; i normali avvisi operativi (per esempio un disco secondario momentaneamente scollegato) non terminano il server.
- Identità del nodo ed epoch restano nel DB: dopo un riavvio il server riprende subito lo stesso heartbeat.
- Riavvio durante attivazione/disattivazione/ripristino: il server avvia automaticamente la riconciliazione. Se Supabase è irraggiungibile resta bloccato; non decide mai da solo di essere primario.
- Heartbeat scaduto: Supabase espone `recovery`, non cloud scrivibile. Il pubblico continua a vedere l’ultimo mirror; le scritture restano sospese finché l’operatore recupera il PC, esegue un failover esplicito o passano 12 ore (vedi "Chiusura dimenticata"). Un torneo che resta senza Internet per più di 12 ore va chiuso dal PC prima di usare l'Admin online.
- PC non recuperabile ma journal remoto integro: un server sostitutivo scarica l’ultimo backup, riproduce in ordine le operazioni successive dal journal Supabase e rifiuta l’attivazione se rileva un buco di versione.
- PC e disco definitivamente persi: solo dopo la scadenza della lease, un Admin Supabase può usare il pulsante di failover d’emergenza; l’epoch viene incrementato e il vecchio processo resta revocato se ricompare.
- Guasto fisico del disco prima che l’outbox sia arrivata a Supabase: nessun software su un solo disco può garantire zero perdita. Per il torneo usare UPS e un secondo supporto/backup del folder `data`.

La replica sincrona è facoltativa, salvo `FLBP_REQUIRE_SECONDARY_BACKUP=1`. Vengono conservate le ultime 24 copie autonomamente ripristinabili dello stato applicativo corrente, ciascuna con snapshot privato/pubblico, metadati e operazioni pending; le vecchie righe di audit restano nel DB primario. Questo evita di copiare centinaia di MB a ogni referto e mantiene libere le letture pubbliche anche durante una raffica. Al riavvio una copia già verificata della medesima versione viene riutilizzata, senza duplicarla. Con la replica obbligatoria, se il supporto viene scollegato dopo il commit SQLite ma prima della copia, la risposta resta di errore ritentabile: lo stesso `operationId` completerà la replica senza duplicare la modifica. Con la replica facoltativa il salvataggio viene confermato e la copia riprende al ritorno del disco. Proteggere il disco secondario con BitLocker perché contiene lo snapshot privato del torneo.

## Ripristino dalla replica secondaria

1. Arrestare completamente FLBP Server (anche il task pianificato, se in esecuzione).
2. Avviare `Ripristina backup FLBP Server.cmd` e scegliere una copia `.sqlite`; lasciando vuoto viene usata la più recente della replica configurata.
3. Il programma esegue `PRAGMA integrity_check`, controlla schema/workspace, ricopia e ricontrolla il file. Il DB precedente e gli eventuali WAL/SHM vengono spostati in una cartella `pre-restore-*`, non cancellati.
4. Avviare il server. Se il backup era primario, tutte le scritture restano bloccate in `restore-pending`.
5. Premere **Risolvi transizione**: la RPC service-only verifica nodo, epoch, versione e ultima operationId. Non esiste un reset manuale che possa forzare le scritture.

Non confermare la ripresa se sul cloud è già stato eseguito il failover d'emergenza. In quel caso l'epoch precedente è revocato e i dati del backup devono essere riconciliati prima di una nuova attivazione.

## Confine delle sorgenti e identità del nodo

Il server desktop compila e serve esclusivamente `FLBP ONLINE/dist`: quella è la sorgente applicativa canonica sia per il sito sia per la finestra locale. La cartella storica `FLBP LOCALE` non viene caricata dal server e non va modificata aspettandosi effetti sull'app Windows. La validazione di avvio rifiuta esplicitamente una configurazione `FLBP_WEB_DIST` che punti alla cartella legacy.

Non copiare mai la cartella `data` su un secondo PC per creare un clone: contiene `node_id`, epoch e outbox dell'autorità locale. Per sostituire il computer usare soltanto la procedura di ripristino verificato. Finché il PC primario non è fisicamente spento o revocato, non attivare un secondo server sullo stesso workspace, anche se la rete del primo sembra assente.

## Comandi

```powershell
npm run check
npm test
npm run preflight
npm run restore -- --backup "E:\FLBP Backup\flbp-local-v123-....sqlite"
npm start
```

Il pannello è disponibile su `http://localhost:8787/`; la web app identica a quella pubblica è su `http://localhost:8787/app/`. Le TV sulla stessa rete aprono `http://IP-DEL-PC:8787/app/`: interrogano SQLite con ETag circa ogni secondo e non generano traffico Supabase.
