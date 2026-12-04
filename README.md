# REȚEAUA

> **Cercul celor care știu** – management pentru forța de muncă hibridă (oameni + agenți AI), cu taskuri criptate end-to-end.
> Hackathon Code Quest 2026 · Dezvoltare software

Fiecare task e criptat **pe telefon** (AES-256-GCM, schimb de chei hibrid post-cuantic P-256 + ML-KEM-768). Serverul păstrează doar text criptat. REȚEAUA **arată** cine are cheia unui task, **recomandă** delegări care nu extind acest cerc și **îl închide** automat când munca se termină: cheia se schimbă, iar intermediarii pierd accesul.

**Fluxul:** managerul creează un task criptat și îl atribuie unui grup → liderul îl împarte în subtaskuri și le deleagă oamenilor sau agenților, urmând recomandarea **Dispecerului** (determinist) → fiecare pas e auditat și afișat în **lanțul de delegare** → la finalizarea tuturor subtaskurilor taskul principal **se închide automat**, toți participanții sunt **notificați**, iar **cercul se închide**.

📄 [Arhitectura](docs/ARHITECTURA.md) · 🔐 [Securitatea (STRIDE, OWASP)](docs/SECURITATE.md) · 🎬 [Demo](docs/DEMO.md) · 🔌 [Contractul API](docs/CONTRACT_API.md)

## Criteriu → fișiere care îl implementează

| # | Criteriu | Pct. | Unde | Stare |
|---|---|---|---|---|
| 1 | Server (API) + client mobil cu UI intuitiv | 5 | `backend/app/`, `mobile/src/app/`, `mobile/src/components/` | ✔ |
| 2 | Endpoint-uri: înregistrare, autentificare, taskuri | 4 | `backend/app/auth/router.py`, `backend/app/tasks/router.py` · documentate automat la `/docs` | ✔ |
| 3 | Comunicare client–server securizată | 5 | JWT 15 min legat de dispozitiv + refresh rotit (`core/security.py`), rate limit (`core/rate_limit.py`), headere de securitate, HTTPS/WSS prin tunel | ✔ |
| 4 | Autentificare / înregistrare | 5 | argon2id peste o cheie derivată pe telefon (parola nu pleacă de pe telefon), recuperarea cheilor pe un telefon nou: `backend/app/auth/`, `mobile/src/account/flows.ts` | ✔ |
| 5 | Confidențialitate, integritate, autenticitate, disponibilitate | 6 | E2E (`mobile/src/crypto/`), audit cu lanț de hash-uri (`backend/app/audit/`), semnături Ed25519 (`core/signatures.py`), revocarea dispozitivelor, backup + `scripts/restore.sh` | ✔ |
| 6 | Grupuri + creare task (titlu, descriere, termen) | 5 | `backend/app/groups/`, `backend/app/tasks/service.py`, ecranele Echipă și Dosar / Task nou | ✔ |
| 7 | Delegare: max 3, nu către cine l-a primit deja | 5 | `backend/app/tasks/delegation.py`, Dispecerul `backend/app/dispatch/`, teste `backend/tests/test_delegation.py` | ✔ |
| 8 | Lanțul de delegare vizual (X → Y → Z și T), deasupra cardului | 10 | `mobile/src/components/DelegationChain.tsx`, `TaskCard.tsx`, Pânza (`mobile/src/components/panza/`, `GET /graph`) | ✔ |
| 9 | Notificarea participanților la finalizare | 10 | `backend/app/notifications/` (mesaje pe rol, tot lanțul), WebSocket `backend/app/realtime/`, `mobile/src/api/real/realtime.ts` | ✔ |
| 10 | Logging / audit **local și pe server** | 5 | server: `backend/app/audit/` (lanț de hash-uri) + `GET /audit/verify` · local: jurnalul criptat pe telefon `mobile/src/log/localLog.ts` + ecranul Jurnal `mobile/src/app/(app)/journal.tsx` | ✔ |
| 11 | Criptare end-to-end ≥ 128 biți | 20 | `mobile/src/crypto/` (256 biți, hibrid post-cuantic), `mobile/src/account/flows.ts`, închiderea cercului (`tasks/delegation.py`, `rekey`), `scripts/show_db.sh` | ✔ |
| 12 | Prezentare + versionare | 20 | istoric git pe branch-uri `feat/*`, README, `docs/` | ✔ |
| bonus | Ierarhie lider/membri, subtaskuri, **închiderea automată a părintelui**, cross-platform | – | `backend/app/tasks/service.py` (`create_subtask`, `_maybe_close_parent`), Expo (Android + iOS) | ✔ |

## Ce o face diferită

- **Criptare care devine instrument de management:** cercul celor care au cheia e afișat, minimizat la delegare și închis la final.
- **Post-cuantic:** cheia fiecărui task e împachetată cu ECDH P-256 **și** ML-KEM-768 (FIPS 203) – rezistă dacă oricare dintre ele rezistă.
- **Serverul nu e de încredere:** nu are nicio cheie de task, iar telefonul verifică local orice decizie automată a serverului care ar muta o cheie.
- **AI-ul muncește, nu decide:** Scrib (ecranul Ședință) transformă ședințele în propuneri de taskuri, dar atribuirea (Dispecerul) și accesul (`authorize()`) sunt deterministe, explicabile și auditate.

## Arhitectură pe scurt

```
 Aplicație mobilă (Expo, Android + iOS) ── criptare/decriptare locală, chei în Keychain/Keystore
      │  HTTPS + WSS
      ▼
 API FastAPI (rol DB restricționat) ──► PostgreSQL 16 (doar text criptat + metadate, audit append-only)
      │                                      ▲
      └── Scrib ──► Gemini                   └── backup periodic (pg_dump) · migrate (one-shot, rol owner)
```

| Componentă | Tehnologii |
|---|---|
| `backend/` | Python 3.11, FastAPI, SQLAlchemy 2 (async), Alembic, PostgreSQL 16, argon2id, PyJWT, cryptography |
| `mobile/` | React Native + Expo SDK 58, TypeScript, expo-router, TanStack Query, zustand, `@noble/*` (criptografie JS pură) |
| Infrastructură | Docker Compose: `db`, `migrate`, `api`, `backup`, `test` |

## Pornire

```bash
cp .env.example .env               # completează secretele (POSTGRES_PASSWORD, APP_DB_PASSWORD, JWT_SECRET, SCRIB_STORAGE_KEY)
docker compose up -d --build
curl http://localhost:8000/health  # {"status":"ok","database":"ok"}
# Documentația API interactivă: http://localhost:8000/docs

cd mobile && npm install && npx expo start   # Expo Go sau emulator Android („a”)
```
- Emulator Android → serverul local e `http://10.0.2.2:8000` (implicit). Telefon fizic → `EXPO_PUBLIC_API_URL` = adresa HTTPS a tunelului.
- `EXPO_PUBLIC_API_MODE=mock` pornește aplicația pe date sintetice, fără server.

## Teste

| Ce | Comandă | Rezultat |
|---|---|---|
| Backend (reguli, securitate, notificări, Scrib) | `docker compose run --rm test` | 162 de teste |
| Nucleul criptografic, comparat cu WebCrypto și vectori oficiali | `cd mobile && npm run test:crypto` | 21 de teste |
| Cap-coadă cu chei reale contra serverului (două „telefoane”, delegare, închiderea cercului, semnături TypeScript ↔ Python) | `E2E_API_URL=http://localhost:8000 E2E_PROMOTE='bash ../scripts/promote.sh {email} {role} secret' npm run test:crypto` | 4 scenarii |

## Scripturi

| Script | Ce face |
|---|---|
| `scripts/show_db.sh [task-id]` | arată ce stochează serverul: metadate și **doar** text criptat |
| `scripts/restore.sh [fișier]` | restaurează cel mai recent backup (demonstrabil live) |
| `scripts/backup.sh` | backup periodic, rulat de containerul `backup` (ultimele 10 păstrate) |
| `scripts/promote.sh <email> <rol> [clearance]` | setează rolul unui cont (administrare / demo) |

## Structura

```
backend/app/   auth · users · groups · tasks (delegare, subtaskuri) · dispatch (Dispecerul) · delegation (Pânza)
               skills · notifications · realtime · meetings (Scrib) · audit · core (authz, evenimente, semnături)
mobile/src/    crypto (nucleul E2E) · account (fluxuri) · api (client real + mock) · app (ecrane) · components
scripts/       backup, restaurare, show_db, promote
docs/          ARHITECTURA, SECURITATE, DEMO, CONTRACT_API
```

> Toate datele demo sunt **sintetice**.
