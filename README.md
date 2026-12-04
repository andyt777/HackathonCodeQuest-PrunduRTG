# REȚEAUA

> **Cercul celor care știu** – management pentru forța de muncă hibridă (oameni + agenți AI), cu taskuri criptate end-to-end.
> Hackathon Code Quest 2026 · Dezvoltare software

Fiecare task e criptat pe telefon (AES-256-GCM, schimb de chei hibrid post-cuantic P-256 + ML-KEM-768). REȚEAUA **arată** cine are cheia unui task, **recomandă** delegări care nu extind acest cerc și **îl închide** automat când munca se termină.

Specificația completă: [`RETEAUA_CLAUDE_CODE (5).md`](./RETEAUA_CLAUDE_CODE%20(5).md) · Decizii: [`docs/DECIZII.md`](./docs/DECIZII.md)

## Arhitectură

```
 Aplicație mobilă (Expo, Android + iOS)
   │  criptare / decriptare locală, chei în secure store
   │  HTTPS + WSS (tunel cloudflared în demo)
   ▼
 API FastAPI ──► PostgreSQL 16 (doar text criptat + metadate)
   │                ▲
   │                └── backup (pg_dump periodic → ./backups)
   └── runner agenți AI (Spider, Scrib, Redactor) ──► Gemini
```

| Componentă | Tehnologii |
|---|---|
| `backend/` | Python 3.11, FastAPI, SQLAlchemy 2 (async), Alembic, PostgreSQL 16 |
| `mobile/` | React Native + Expo SDK 58, TypeScript, expo-router, zustand |
| Infrastructură | Docker Compose: `db`, `api`, `backup` |

## Pornire rapidă

### Backend
```bash
cp .env.example .env          # completează POSTGRES_PASSWORD, JWT_SECRET etc.
docker compose up -d --build
curl http://localhost:8000/health      # {"status":"ok","database":"ok"}
```
Documentația API (OpenAPI): <http://localhost:8000/docs>

Teste:
```bash
docker compose exec api pytest -q
```

### Mobil
```bash
cd mobile
npm install
npx expo start            # scanează codul QR cu Expo Go sau apasă „a” pentru emulator Android
```
Verificări: `npm run typecheck` · `npx expo lint`

### Backup și restaurare
Serviciul `backup` face `pg_dump` la fiecare `BACKUP_INTERVAL_MIN` minute în `./backups` și păstrează ultimele `BACKUP_KEEP` fișiere.
```bash
./scripts/restore.sh                       # restaurează cel mai recent backup
./scripts/restore.sh backups/<fișier>.dump # sau un backup anume
```

## Criteriu → fișiere care îl implementează

| # | Criteriu | Puncte | Fișiere | Stare |
|---|---|---|---|---|
| 1 | Server (API) + client mobil cu UI intuitiv | 5 | `backend/app/main.py`, `mobile/src/app/` | E0 schelet |
| 2 | Endpoint-uri: înregistrare, autentificare, taskuri | 4 | – | E1, E3 |
| 3 | Comunicare client–server securizată | 5 | `backend/app/core/security_headers.py` | E0 parțial, E1, E7 |
| 4 | Autentificare / înregistrare | 5 | – | E1, E7 |
| 5 | Confidențialitate, integritate, autenticitate, disponibilitate | 6 | `docker-compose.yml` (backup), `scripts/backup.sh`, `scripts/restore.sh` | E0 parțial, E7 |
| 6 | Grupuri + creare task | 5 | – | E3 |
| 7 | Delegare: max 3, nu către cine l-a primit deja | 5 | – | E4 |
| 8 | Lanțul de delegare vizual | 10 | – | E6 |
| 9 | Notificări la finalizare | 10 | – | E5 |
| 10 | Audit local și pe server | 5 | – | E1, E7 |
| 11 | Criptare end-to-end ≥ 128 biți | 20 | – | E2, E4 |
| 12 | Prezentare + versionare | 20 | istoric git, `docs/` | continuu |

## Structura repository

```
backend/    API FastAPI (app/<modul>), migrări Alembic, teste
mobile/     aplicația Expo (src/app = ecrane, src/components, src/store …)
scripts/    backup.sh, restore.sh (+ tunnel, demo-reset, seed-keys în etapele următoare)
docs/       DECIZII.md (+ ARHITECTURA, SECURITATE, DEMO, PREZENTARE)
backups/    dump-uri PostgreSQL (ignorate de git)
demo-data/  documente și înregistrări sintetice (etapele E8–E12)
```

> Toate datele demo sunt **sintetice**.
