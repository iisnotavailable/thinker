# Thinker

Ambiente web per scrivere, eseguire e condividere codice in container Docker isolati.

## Funzionalità (versione locale)
- **6 linguaggi supportati:** Python, C, C++, Java, Go e Rust (5 immagini runner; `gcc` copre C e C++)
- **Editor CodeMirror 6** con evidenziazione della sintassi, indentazione e pannello **Stdin** richiudibile
- **Esecuzione isolata** in container Docker (`--network none`, `--read-only`, `--cap-drop ALL`, `no-new-privileges`, `STDIN_B64` passato via file `/tmp/stdin.txt`, timeout e troncamento output a 1 MB)
- **Cronologia CRUD** su Cosmos DB (emulatore locale) e sorgenti/output su Azurite (Blob + Queue)
- **Condivisione snippet** in sola lettura (`/s/<id>`) con apertura nell'editor
- **Rate limiting** sugli endpoint dell'API

## Struttura del repository
- `api/` — API Express + worker di esecuzione in TypeScript (Bun)
- `frontend/` — Frontend SvelteKit statico con CodeMirror 6 (Bun + Vite)
- `runners/` — Dockerfile, entrypoint e `build.sh` per `python`, `gcc`, `java`, `go`, `rust`
- `docker-compose.yml` — Azurite e Cosmos DB vNext Linux Emulator
- `dev.sh` — Avvio unico in locale di servizi, API, worker e frontend
- `.env.example` — Template delle variabili d'ambiente

## Avvio rapido in locale
Prerequisiti: Docker (con Compose) e Bun.

```bash
cp .env.example .env
# Compila le immagini runner
./runners/build.sh
# Avvia emulatori, API, worker e frontend
./dev.sh
```

- Frontend: `http://localhost:5173`
- API: `http://localhost:3000` (health check: `/health`)
