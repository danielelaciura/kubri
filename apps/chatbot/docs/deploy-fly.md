# Deploy del chatbot su Fly.io

Decisione: spec D146. File: `apps/chatbot/Dockerfile`, `apps/chatbot/Dockerfile.dockerignore`,
`apps/chatbot/fly.toml`.

**Stato:** l'immagine e la configurazione sono pronte e provate in locale. Il deploy vero aspetta
il piano 11, cioè conservazione dei dati, testi ufficiali dei consensi, avvisi e passaggio da
Make. Prima di allora si può fare solo una prova contro Supabase **dev** con il numero WhatsApp di
test.

## 0. Com'è fatto

- **Un'immagine, due gruppi di processi.** `web` riceve il webhook di Meta ed è l'unico raggiungibile
  da internet (`https://<app>.fly.dev/webhooks/whatsapp`). `worker` fa tutto il resto: turni, LLM,
  invii, dashboard, CV. Sono due macchine da 512 MB, sempre accese.
- **Spegnimento ordinato.** A ogni deploy Fly manda SIGTERM. Il worker smette di prendere lavori e
  finisce quelli in corso, fino a 90 s. Fly aspetta 120 s (`kill_timeout`) prima di forzare.
  Provato in locale: tutti e due si fermano puliti (exit 0).
- **Niente segreti nell'immagine.** I file `.env` sono esclusi dalla build. Le variabili segrete
  stanno solo nel gestore dei segreti di Fly (`fly secrets`).
- **Le migrazioni non partono da Fly.** Si applicano a mano, prima del deploy, come per la
  dashboard. Le credenziali di `bot_migrator` non vanno mai sulle macchine.

### Misure locali (2026-12-09)

| Processo | Memoria residente | Note |
|---|---|---|
| web | 230–340 MB | con 256 MB arriva a 247 MB su 256: troppo stretto |
| worker | 170–200 MB a riposo | sale con LLM e PDF dei CV |

Immagine: circa 180 MB compressi.

### Costi indicativi (listino Fly di ottobre 2026, Londra)

Due macchine `shared-cpu-1x` da 512 MB costano circa 8–10 $/mese. L'IPv4 condiviso è gratuito,
mentre un IPv4 dedicato costa 2 $/mese e non serve. Il traffico in uscita in Europa costa
0,02 $/GB, per noi trascurabile. Fly applica un ricarico per regione (Londra circa +13,5%):
controlla il calcolatore prezzi prima di fidarti delle cifre.

## 1. Una volta sola, sul tuo Mac

```bash
brew install flyctl
fly auth login
```

Sull'account Fly devono già esserci:

- l'organizzazione **Kubri**;
- la carta di credito, con il piano Pay As You Go;
- il DPA firmato (dashboard di Fly → Compliance; se non lo trovi, scrivi a compliance@fly.io).

## 2. Una volta per app

Si creano due app separate, una per dev e una per prod. Hanno segreti diversi e puntano a
progetti Supabase diversi.

```bash
fly apps create kubri-chatbot-dev --org kubri
fly apps create kubri-chatbot --org kubri
```

`--org` vuole lo slug dell'organizzazione, che puoi leggere con `fly orgs list`.

I nomi delle app sono unici su tutto Fly. Se un nome è già preso, cambia `app` in `fly.toml`, o
usa `--app <nome>` in ogni comando, come negli esempi sotto per dev.

Prima di aprire il chatbot alle macchine di Fly, su Supabase ci vogliono gli utenti del database
e le migrazioni (`docs/local-test-setup.md` §11, punti 1–2).

### Segreti

Fly dà gli stessi segreti a tutte le macchine dell'app, sia `web` sia `worker`. Caricali da
terminale. Non salvarli in nessun file del repository.

```bash
fly secrets set --app kubri-chatbot-dev --stage \
  DATABASE_URL='postgresql://bot_app:…@…:6543/postgres?schema=bot' \
  QUEUE_DATABASE_URL='postgresql://bot_app:…@…:5432/postgres' \
  META_APP_SECRET='…' \
  META_VERIFY_TOKEN='…' \
  CONSENT_HASH_SECRET='…' \
  MISTRAL_API_KEY='…' \
  KUBRI_BASE_URL='https://…' \
  CHATBOT_WEBHOOK_SECRET='…'
```

| Segreto | A cosa serve | Note |
|---|---|---|
| `DATABASE_URL` | query del chatbot | utente `bot_app`, pooler di transazione **6543**, sempre `?schema=bot` |
| `QUEUE_DATABASE_URL` | pg-boss | utente `bot_app`, connessione di sessione **5432** (mai 6543) |
| `META_APP_SECRET`, `META_VERIFY_TOKEN` | web: firma e verifica del webhook | dall'app Meta (dev o prod) |
| token del numero | worker: invio su WhatsApp | il **nome** della variabile è quello dato al numero con `senders add --token-secret`; in prod, il token permanente di un utente di sistema |
| `CONSENT_HASH_SECRET` | prova dei consensi | ≥ 32 caratteri, **mai** ruotato. Il valore di prod va conservato anche fuori da Fly, in un gestore di password |
| `MISTRAL_API_KEY` | interpretazione e traduzioni | |
| `KUBRI_BASE_URL`, `CHATBOT_WEBHOOK_SECRET` | invio dei candidati alla dashboard | stesso segreto impostato su Vercel per quell'ambiente |

`--stage` salva i segreti senza riavviare niente: entrano in uso al primo `fly deploy`.
`fly secrets list` mostra solo i nomi, mai i valori.

Le variabili non segrete (`NODE_ENV=production`, `LOG_LEVEL`, `PORT`) stanno già in `fly.toml`.
Le impostazioni facoltative del runtime (`WORKER_BATCH_SIZE` e simili, vedi `.env.example`) si
aggiungono lì, nella sezione `[env]`.

## 3. A ogni rilascio, in quest'ordine

Tutti i comandi partono dalla **radice del repository**.

1. **Backup**, se la migrazione è rischiosa: `pg_dump "<URL diretto>" > /tmp/kubri-bot-pre-<nome>.sql`.
2. **Migrazioni prima del codice**, con l'utente `bot_migrator`:

   ```bash
   cd apps/chatbot && DATABASE_URL='<URL diretto 5432 come bot_migrator>?schema=bot' pnpm db:deploy && cd ../..
   ```

   Poi controlla con `pnpm db:status` (nessuna migrazione in sospeso). Su un database
   condiviso non si usano mai `migrate dev`, `db push` né `migrate reset`.
3. **Deploy:**

   ```bash
   fly deploy . --config apps/chatbot/fly.toml --dockerfile apps/chatbot/Dockerfile --ignorefile apps/chatbot/Dockerfile.dockerignore --ha=false
   ```

   Per dev aggiungi `--app kubri-chatbot-dev`. Fly costruisce l'immagine sui suoi server, poi
   sostituisce le macchine una alla volta. Con `--ha=false` crea una sola macchina per gruppo, mentre
   senza ne creerebbe due per `web`. Se le macchine sono di più, riportale a una con
   `fly scale count web=1 worker=1`.
4. **Controlli:**
   - `fly status`: una macchina `web` e una `worker`, tutte e due `started`, con il controllo di
     `web` `passing`;
   - `curl https://<app>.fly.dev/health` risponde `{"status":"ok"}`;
   - `fly logs`: il worker scrive `worker started`, il web `web listening on :8080`.

## 4. Collegare Meta (solo la prima volta per app)

Nell'app Meta (quella di test per dev), in WhatsApp → Configurazione:

- **URL di callback:** `https://<app>.fly.dev/webhooks/whatsapp`;
- **Token di verifica:** lo stesso valore di `META_VERIFY_TOKEN`;
- **Campo sottoscritto:** `messages`.

Meta verifica subito l'URL con una richiesta GET, che il web deve accettare. Per la prova in dev
segui poi la lista di controllo di `docs/local-test-setup.md` §8.5, con il worker su Fly al posto
di quello sul Mac.

Il passaggio del numero vero da Make al chatbot ha una sua procedura (piano 11, `make-cutover`),
da fare solo dopo i punti aperti del piano 11.

## 5. Se qualcosa va storto

- **Tornare alla versione precedente:** `fly releases` mostra le versioni con la loro immagine;
  `fly deploy --image <immagine della versione buona>` (stessi `--config`/`--app`). Una migrazione
  già applicata **non** torna indietro da sola: per questo le migrazioni devono restare
  compatibili con il codice precedente, oppure si ripristina il backup del passo 3.1.
- **Una macchina che non parte:** `fly logs --app <app>`. Il worker si ferma con una riga sola se
  manca un segreto obbligatorio (`CONSENT_HASH_SECRET`, `QUEUE_DATABASE_URL`, `KUBRI_BASE_URL` …).
- **Fermare tutto subito**, per esempio per riportare il numero su Make: si cambia l'URL del
  webhook nell'app Meta, poi `fly scale count web=0 worker=0`. I messaggi in coda restano nel
  database e partono alla riaccensione.

## 6. Provare l'immagine sul Mac

```bash
docker build -f apps/chatbot/Dockerfile -t kubri-chatbot:local .
```

Con il Postgres locale acceso (`pnpm db:up`), il web si avvia così:

```bash
docker run --rm -p 18080:8080 -e DATABASE_URL='postgresql://postgres:postgres@host.docker.internal:54329/kubri_bot_dev?schema=bot' -e QUEUE_DATABASE_URL='postgresql://postgres:postgres@host.docker.internal:54329/kubri_bot_dev' -e META_APP_SECRET=dev -e META_VERIFY_TOKEN=dev kubri-chatbot:local web start
```

Poi `curl localhost:18080/health`. Senza argomenti l'immagine avvia il worker in modalità
produzione, che vuole tutti i segreti della tabella sopra.
