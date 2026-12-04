# Arhitectura REȚEAUA

> Management pentru forța de muncă hibridă (oameni + agenți AI) cu taskuri criptate end-to-end.
> Ideea centrală – **„Cercul celor care știu”**: cine are cheia unui task e exact cine are voie să-l cunoască.

## 1. Componente

```
┌──────────────────────────────┐          HTTPS + WSS          ┌─────────────────────────────┐
│ Aplicația mobilă (Expo)      │ ────────────────────────────► │ API FastAPI (container api) │
│ Android + iOS, TypeScript    │ ◄──── WebSocket /ws ───────── │ rol DB restricționat        │
│                              │                                │                             │
│ • criptare/decriptare locală │                                │ • reguli, autorizare        │
│ • chei private în Keychain / │                                │ • delegare + Dispecer       │
│   Keystore                   │                                │ • notificări, audit         │
│ • semnături Ed25519          │                                │ • Scrib (Gemini)            │
└──────────────────────────────┘                                └──────────────┬──────────────┘
                                                                               │ SQL (asyncpg)
             ┌──────────────────┐   aplică schema și se oprește   ┌────────────▼──────────────┐
             │ migrate (one-shot)│ ─────────────────────────────► │ PostgreSQL 16             │
             └──────────────────┘     (rol owner)                 │ doar text criptat +       │
             ┌──────────────────┐     pg_dump periodic            │ metadate; audit append-only│
             │ backup           │ ◄────────────────────────────── │                           │
             └──────────────────┘     → ./backups                 └───────────────────────────┘
```

| Container | Rol | Credențiale |
|---|---|---|
| `db` | PostgreSQL 16, doar pe `127.0.0.1` | – |
| `migrate` | aplică migrările Alembic și se oprește | owner |
| `api` | FastAPI + Uvicorn, doar pe `127.0.0.1` (tunel HTTPS în demo) | **rol restricționat** `reteaua_app` (fără UPDATE/DELETE pe audit) |
| `backup` | `pg_dump` la `BACKUP_INTERVAL_MIN`, păstrează ultimele 10 | owner (citire) |
| `test` | suita pytest, profil separat | owner (doar pentru baza de test) |

## 2. Backend (`backend/app/`)

| Modul | Ce face |
|---|---|
| `core/` | configurare, conexiune DB, JWT + argon2id, `authorize()` (toate deciziile de acces), headere de securitate, rate limit, **evenimente** (`events.py`), **semnături Ed25519** (`signatures.py`) |
| `auth/` | înregistrare, prelogin (salt KDF), login, refresh rotit, logout, dispozitive și revocare |
| `users/` · `groups/` · `skills/` | profil, chei publice, director; grupuri și lideri; competențe și clearance |
| `tasks/` | taskuri criptate, subtaskuri, mașina de stări, închiderea automată a părintelui, **delegarea** (`delegation.py`), participanții lanțului |
| `dispatch/` | **Dispecerul** determinist: filtrare, scor, explicație, plicul și propunerile |
| `delegation/graph.py` | Pânza: colegii, firele de delegare, cercul unui task |
| `notifications/` · `realtime/` | notificări pe rol la tot lanțul, centrul de notificări, WebSocket `/ws` |
| `meetings/` · `ai/` | Scrib: ședințe transcrise pe bucăți, sugestii de taskuri; adaptor Gemini cu cache |
| `audit/` | jurnal append-only cu lanț de hash-uri SHA-256, `GET /audit/verify` |

## 3. Aplicația mobilă (`mobile/src/`)

| Folder | Ce face |
|---|---|
| `crypto/` | nucleul criptografic, TypeScript pur: AES-256-GCM, P-256 + ML-KEM-768, HKDF, PBKDF2, Ed25519, amprenta cheii |
| `account/flows.ts` | înregistrare, login cu recuperarea cheilor, criptarea taskurilor, delegarea (împachetarea cheii), închiderea cercului, semnături |
| `api/client.ts` | interfața `ApiClient` folosită de toate ecranele |
| `api/real/` | implementarea pe serverul real: decriptează **imediat după** fiecare cerere, verifică local deciziile serverului care mută chei |
| `api/mock/` | aceleași ecrane pe date sintetice (`EXPO_PUBLIC_API_MODE=mock`) |
| `app/` · `components/` | ecranele (Acasă/Dosar, Taskuri, Aprobări, Ședință, Pânza, Echipă, Detaliu, Împărțire, Notificări) |
| `store/` | sesiunea (tokenuri și chei doar în memorie) și stocarea securizată (Keychain / Keystore) |

## 4. Fluxurile principale

### Crearea unui task
```
telefon: task_key aleator → AES-256-GCM(titlu, descriere) → împachetează task_key pentru creator (+ lider)
      → semnează (opțional) → POST /tasks
server:  verifică rolul, clearance-ul, că envelope-urile sunt exact pentru cine trebuie → stochează DOAR text criptat
```

### Delegarea
```
telefonul celui care deleagă: își deschide envelope-ul → task_key → îl împachetează pentru noul executant
server: max 3 delegări · nu cui l-a primit deja · clearance · envelope exact → atribuire + notificare
```

### Finalizarea și închiderea cercului
```
aprobarea ultimului subtask → părintele se închide automat → notificări la tot lanțul (WebSocket + centru)
telefonul liderului: cheie nouă (v+1) → recriptează conținutul → envelope-uri doar pentru creator, lider, executantul final
intermediarii și agenții: rămân cu cheia veche, fără nimic de decriptat
```

## 5. Datele (tabele principale)

`users` (chei publice, backup criptat al cheilor private, clearance) · `devices` · `refresh_tokens` (doar hash) ·
`groups` · `group_members` · `tasks` (metadate în clar + `encrypted_*`) · `task_key_envelopes` (cheia împachetată per
participant și versiune) · `task_assignments` (lanțul de delegare) · `skills` · `user_skills` · `dispatch_proposals` ·
`notifications` · `signatures` · `meetings` (transcrieri sigilate) · `audit_events` (append-only, lanț de hash-uri).

## 6. Decizii de arhitectură care merită spuse

- **Serverul nu e de încredere pentru conținut:** nu are nicio cheie de task; tot ce poate citi sunt metadatele.
- **Telefonul nu e de acord orbește cu serverul:** decizia automată a Dispecerului și lista de rekey sunt verificate local înainte de a muta o cheie.
- **Un singur loc pentru autorizare** (`authorize()`), **un singur loc pentru evenimente** (`core/events.py`), **un singur client** pentru ecrane (`ApiClient`).
- **AI-ul muncește, nu decide:** Dispecerul și autorizarea sunt deterministe; Scrib doar propune, omul aprobă.
- **Disponibilitate:** containere cu repornire automată, `/health` cu verificarea bazei, backup periodic și restaurare cu o comandă.
