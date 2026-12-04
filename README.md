# REȚEAUA

> **Cercul celor care știu** – management pentru forța de muncă hibridă (oameni + agenți AI), cu taskuri criptate end-to-end.
> Hackathon Code Quest 2026 · Dezvoltare software

Fiecare task e criptat pe telefon (AES-256-GCM, schimb de chei hibrid post-cuantic P-256 + ML-KEM-768). REȚEAUA **arată** cine are cheia unui task, **recomandă** delegări care nu extind acest cerc și **îl închide** automat când munca se termină.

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

Teste (container separat cu unelte de test; rulează pe o bază `<db>_test`, recreată la fiecare rulare):
```bash
docker compose run --rm test
```

Serviciile: `db` (PostgreSQL), `migrate` (aplică migrările cu rolul owner și se oprește), `api` (rulează doar cu rolul restricționat al aplicației), `backup`.

Secrete obligatorii (vezi `.env.example`): `POSTGRES_PASSWORD`, `APP_DB_PASSWORD` (rolul restricționat al aplicației), `JWT_SECRET` (minim 32 de caractere).

### Mobil
```bash
cd mobile
npm install
npx expo start            # scanează codul QR cu Expo Go sau apasă „a” pentru emulator Android
```
Verificări: `npm run typecheck` · `npx expo lint` · `npm run test:crypto` (nucleul criptografic, verificat și față de WebCrypto)

Test end-to-end contra API-ului pornit (telefonul B recuperează cheile și decriptează taskul creat pe telefonul A):
```bash
cd mobile
E2E_API_URL=http://localhost:8000 E2E_PROMOTE='bash ../scripts/promote.sh {email} {role} secret' npm run test:crypto
```
(pornește API-ul cu `RATE_LIMIT_AUTH=100/minute` pentru acest test: face ~8 înregistrări/autentificări)

### Delegarea și Dispecerul
- Un task se poate delega de **maximum 3 ori**, **niciodată cuiva care l-a primit deja**, către o persoană sau un grup (toți membrii primesc cheia), doar celor cu clearance suficient.
- Cheia taskului se împachetează **pe telefonul celui care deleagă** pentru noul executant; serverul nu o vede.
- **Dispecerul** (determinist, fără AI) recomandă executantul: `0.35·competențe + 0.25·(1−încărcare) + 0.20·aprobare din prima + 0.20·are deja cheia`, cu explicație în română.
- **Închiderea cercului:** la finalizare, cheia se înlocuiește (versiunea +1) și se dă doar creatorului, liderului și executantului final – intermediarii și agenții pierd accesul.

### Ciclul de viață al unui task
```
nou ──accept──► acceptat ──start──► in_lucru ──trimite──► in_revizuire ──aprobă──► finalizat
 │                                     ▲                       │
 └─refuz (motiv criptat)─► refuzat     └──── trimite înapoi ───┘        (+ anulat, de creator/manager)
```
Executantul acceptă, lucrează și trimite; aprobă cine a atribuit taskul sau liderul grupului – niciodată executantul însuși. Când toate subtaskurile sunt finalizate, taskul principal se închide automat.

### Criptarea end-to-end, pe scurt
| Ce | Cum |
|---|---|
| Conținutul taskurilor | AES-256-GCM pe telefon, nonce aleator de 12 octeți, date asociate = task + câmp + versiunea cheii |
| Cheia fiecărui task | împachetată pentru fiecare participant: ECDH P-256 + ML-KEM-768 (post-cuantic) → HKDF-SHA256 → AES-256-GCM |
| Parola | nu ajunge niciodată la server: PBKDF2-HMAC-SHA256 (600.000 iterații) → HKDF → cheie de autentificare + cheie de backup separate |
| Cheile private | doar pe telefon (Keychain / Keystore); pe server doar o copie criptată cu cheia de backup |
| Semnături | Ed25519 (folosite din E7) |

Ce stochează serverul, de verificat oricând: `./scripts/show_db.sh`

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
| 2 | Endpoint-uri: înregistrare, autentificare, taskuri | 4 | `backend/app/auth/router.py`, `backend/app/users/router.py`, `backend/app/tasks/router.py`, `backend/app/groups/router.py` | E1 ✔, E3 ✔ |
| 3 | Comunicare client–server securizată | 5 | `backend/app/core/security.py` (JWT), `core/rate_limit.py`, `core/security_headers.py` | E1 ✔, E7 (HTTPS/WSS) |
| 4 | Autentificare / înregistrare | 5 | `backend/app/auth/service.py` (argon2id, refresh rotit), `core/deps.py`, `core/authz.py` | E1 ✔, E7 (biometrie) |
| 5 | Confidențialitate, integritate, autenticitate, disponibilitate | 6 | `docker-compose.yml` (backup), `scripts/backup.sh`, `scripts/restore.sh` | E0 parțial, E7 |
| 6 | Grupuri + creare task (titlu, descriere, termen) | 5 | `backend/app/groups/`, `backend/app/tasks/service.py`, `mobile/src/app/(app)/(tabs)/team.tsx`, `mobile/src/app/(app)/task/new.tsx` | E3 ✔ |
| bonus | Ierarhie lider/membri, subtaskuri, închiderea automată a părintelui | – | `backend/app/tasks/service.py` (`create_subtask`, `_maybe_close_parent`), `mobile/src/app/(app)/task/[id]/split.tsx` | E3 ✔ |
| 7 | Delegare: max 3, nu către cine l-a primit deja | 5 | `backend/app/tasks/delegation.py`, `backend/app/dispatch/` (Dispecerul), `backend/tests/test_delegation.py` | E4 ✔ |
| 8 | Lanțul de delegare vizual | 10 | – | E6 |
| 9 | Notificări la finalizare | 10 | – | E5 |
| 10 | Audit local și pe server | 5 | `backend/app/audit/service.py` (hash-chain), `alembic/versions/0002_auth_audit.py` (append-only) | E1 ✔ server, E7 local |
| 11 | Criptare end-to-end ≥ 128 biți | 20 | `mobile/src/crypto/` (AES-256-GCM, P-256 + ML-KEM-768, PBKDF2, Ed25519), `mobile/src/account/flows.ts`, `backend/app/tasks/`, `backend/app/tasks/delegation.py` (rekey), `scripts/show_db.sh` | E2 ✔, E4 ✔ (delegare, închiderea cercului) |
| 12 | Prezentare + versionare | 20 | istoric git, `docs/` | continuu |

## Structura repository

```
backend/    API FastAPI (app/<modul>), migrări Alembic, teste
mobile/     aplicația Expo (src/app = ecrane, src/components, src/store …)
scripts/    backup.sh, restore.sh, show_db.sh, promote.sh (+ tunnel, demo-reset, seed-keys în etapele următoare)
docs/       documentație (ARHITECTURA, SECURITATE, DEMO în etapele următoare)
backups/    dump-uri PostgreSQL (ignorate de git)
demo-data/  documente și înregistrări sintetice (etapele E8–E12)
```

> Toate datele demo sunt **sintetice**.
