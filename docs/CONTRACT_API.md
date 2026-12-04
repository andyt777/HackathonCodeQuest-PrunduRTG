# Contractul API cerut de aplicația mobilă

> Pentru echipa de backend. Scris din tipurile aplicației (`mobile/src/api/types.ts`) și interfața
> `ApiClient` (`mobile/src/api/client.ts`). Aplicația rulează azi pe un client **mock** cu aceleași
> semnături; fiecare endpoint de mai jos trece pe serverul real în momentul în care există.
>
> Stare: ✅ există în E1 · 🟡 există, dar aplicația are nevoie de câmpuri în plus · ⬜ lipsește
> (etapa din spec §17 în paranteză) · 🆕 nu e în spec §16, îl propunem.

## Convenții

- JSON în **snake_case** (implicit în FastAPI/Pydantic). Aplicația convertește în camelCase într-un singur strat (`mobile/src/api/http.ts`, de scris la integrare).
- Date calendaristice în ISO 8601 UTC. ID-uri UUID ca șir.
- Binare (chei, ciphertext, nonce, semnături) în **base64 standard**, ca în E1.
- Erorile urmează formatul din E1 (`app/core/errors.py`). Aplicația afișează **exact** `detail`, deci mesajul trebuie să fie în română și fără detalii interne. Exemplu: „Nu poți delega cuiva care a primit deja taskul”.
- **Conținutul taskurilor nu circulă niciodată în clar.** Titlul, descrierea, nota de predare, rezultatul și comentariile vin ca `encrypted_*` + `nonce_*`, iar aplicația decriptează local cu `task_key` (E2). Notificările au corp **generic** (fără titlu); titlul se decriptează pe telefon din `task_id`.
- Acțiunile sensibile (creare, delegare, acceptare, aprobare, finalizare) trimit `signature` Ed25519 peste `payload_hash` (E7). Până atunci câmpul poate lipsi.

---

## 1. Autentificare și utilizator (E1)

| Endpoint | Stare | Ce folosește aplicația |
|---|---|---|
| `POST /auth/register` | ✅ | Cheile publice și backup-ul vin din modulul de criptare (E2). |
| `POST /auth/login` | ✅ | `device` = nume + model (din `expo-device`). |
| `POST /auth/refresh` · `POST /auth/logout` | ✅ | Refresh rotit, ținut în `expo-secure-store`. |
| `GET /users/me` | ✅ | `id`, `type`, `name`, `role`, `clearance`. Inițialele le calculează aplicația. |
| `GET /users/me/key-backup` · `GET /users/{id}/public-keys` | ✅ | Folosite de E2 (recuperare chei, key pinning). |
| `GET /devices` · `POST /devices/{id}/revoke` | ✅ | Ecranul Dispozitive. |
| `GET /audit/verify` | ✅ | Ecranul Setări / Jurnal. |

---

## 2. Taskuri (E3)

### `GET /tasks?view=mine|delegated|group|overdue` ✅ (vezi „Implementat pe server” – `delegated` = `created`)
Folosit de: Taskuri (filtre), Pânza (selectorul de task), Echipă (întârziate), Acasă.

```json
[{
  "id": "…", "parent_id": null, "group_id": "…", "group_name": "Juridic", "creator_id": "…",
  "status": "nou|acceptat|in_lucru|in_revizuire|finalizat|refuzat|anulat",
  "priority": "scazuta|normala|ridicata|urgenta",
  "classification": "nesecret|confidential|secret",
  "deadline": "2026-12-10T12:00:00Z",
  "encrypted_title": "base64", "nonce_title": "base64", "key_version": 1,
  "delegation_count": 2, "delegation_limit": 3,
  "circle_size": 4,
  "subtasks": { "total": 4, "done": 1 },
  "source": "manual|scrib|spider|template|dispatcher",
  "is_synthetic": true,
  "chain": [ /* vezi ChainNode */ ]
}]
```

**ChainNode** (lanțul de delegare, criteriul 8), aceeași formă și în `GET /tasks/{id}/chain`:
```json
{ "user": { "id": "…", "type": "human|agent", "name": "Mihai Ionescu", "role": "member", "clearance": "secret" },
  "delegated_by_id": "…|null", "status": "creator|pending|accepted|refused|withdrawn",
  "via_group_name": "Juridic|null", "at": "2026-12-03T09:12:00Z" }
```
Ordinea: cronologică. Primul nod e creatorul (`delegated_by_id: null`). Ramificațiile („X → Y → Z și T”) reies din `delegated_by_id`.

### `GET /tasks/{id}` ✅ (forma reală: „Implementat pe server”)
Folosit de: Detaliu task.

```json
{
  "task": { /* ca mai sus */ },
  "encrypted_description": "base64", "nonce_description": "base64",
  "handoff_notes": { "<user_id destinatar>": { "ciphertext": "base64", "nonce": "base64" } },
  "subtasks": [ /* TaskSummary */ ],
  "circle": {
    "key_version": 2,
    "key_holders": ["user_id", "…"],
    "former_holders": ["user_id"],
    "closed": true
  },
  "allowed_actions": ["accept", "refuse", "submit", "approve", "reject", "delegate", "split"]
}
```
- `allowed_actions` e rezultatul lui `authorize()` pentru utilizatorul curent. Aplicația arată **doar** aceste butoane și nu decide nimic singură.
- `circle.former_holders` = intermediarii care au pierdut cheia la „închiderea cercului”.
- Comutatorul „Serverul vede” afișează câmpurile `encrypted_*`, `nonce_*` și `key_version` exact cum vin.

### Acțiuni pe task ✅ (prin `PATCH /tasks/{id}/status`, vezi „Implementat pe server”)
| Endpoint | Corp | Efecte cerute de aplicație |
|---|---|---|
| `POST /tasks/{id}/accept` | `{ signature? }` | notifică cine a delegat |
| `POST /tasks/{id}/refuse` | `{ reason, signature? }` | `reason` obligatoriu → 422 cu mesaj RO; notifică delegatorul |
| `POST /tasks/{id}/submit` | `{ encrypted_result?, nonce?, signature? }` | status `in_revizuire`; notifică delegatorul și liderul. Nu e permis pe taskuri cu subtaskuri. |
| `POST /tasks/{id}/approve` | `{ signature? }` | `finalizat`, `key_version+1` (rekey); **dacă toate subtaskurile părintelui sunt finalizate, părintele trece automat în `finalizat`** |
| `POST /tasks/{id}/reject` 🆕 | `{ reason? }` | înapoi în `in_lucru` (spec are doar `PATCH /tasks/{id}/status`) |

Răspuns comun (🆕, ca aplicația să anunțe închiderea automată):
```json
{ "message": "Aprobat · cercul s-a închis", "parent_closed": { "id": "…" } }
```

### `POST /tasks` și `POST /tasks/{id}/subtasks` ✅
- **Task nou** (formularul care urcă de jos): `parent_id?`, `encrypted_title`, `encrypted_description`, `nonces`, `deadline`, `priority`, `classification`, `category_skill`, plus envelope-ul creatorului. Validări pe server: termen ≤ părinte, clasificare ≥ părinte (mesaje RO).
- **Împărțire**: `items: [{ encrypted_title, nonce, category_skill, deadline, assignee_user_id, envelope }]`. Creează subtaskurile **și** le deleagă (un singur apel = „Creează și deleagă tot”). Răspuns `{ "created": 2 }`.

---

## 3. Dosarul și Dispecerul (E4)

Dosarul liderului = taskurile create, dar încă nedelegate.

| Endpoint | Stare | Note |
|---|---|---|
| `GET /tasks?view=folder` | ✅ | taskuri ale liderului fără assignment activ; `returned: true` dacă au fost respinse în Aprobări |
| `GET /tasks/{id}/delegation-candidates` | ✅ (doar manager/lider; `?category=` pentru previzualizare) | vezi forma mai jos |
| `POST /dispatch/letters` | ✅ | `{ task_ids: [] }` → Dispecerul (determinist) face câte o propunere pe task |
| `GET /dispatch/proposals` | ✅ | propunerile în așteptare (ecranul Aprobări) |
| aprobare | ✅ | = `POST /tasks/{id}/delegate` cu `proposal_id` și `to_user_id = best` (envelope-ul îl face telefonul) |
| `POST /dispatch/proposals/{id}/reject` | ✅ | taskul se întoarce în dosar (`returned: true`) |
| `POST /tasks/{id}/delegate` | ✅ | delegare directă (tragi un task pe un nod din Pânza) |

**Candidat** (aceeași formă în `delegation-candidates` și în propuneri):
```json
{ "user": { "id": "…", "type": "human", "name": "Mihai Ionescu", "role": "member", "clearance": "secret" },
  "score": 0.62, "skill_match": 0.67, "load": 1.0, "active_tasks": 4, "approval_rate": 0.92,
  "already_has_key": true, "circle_delta": 0, "skills": ["Contracte 2", "Litigii 1"],
  "explanation": "Mihai: Contracte nivel 2, are deja cheia (cerc +0), 4 taskuri active" }
```
Propunere: `{ "id", "task": {…}, "best": Candidat, "alternatives": [Candidat], "ineligible": [{ "user", "reason": "clearance insuficient" }], "weights": { "skills": 0.35, "load": 0.25, "approval": 0.2, "has_key": 0.2 }, "status": "pending" }`.

Formula și ponderile sunt cele din spec §7; aplicația afișează scorul defalcat pe fața din spate a cartonașului („De ce Mihai?”).

---

## 4. Pânza și Echipa (E4/E8)

### `GET /graph` (fără `task_id`) ✅
```json
{ "nodes": [{ "user": {…}, "load": 0.5, "active_tasks": 2, "approval_rate": 0.95,
              "skills": ["Contracte 3"], "fingerprint": "7F3A · 91C2 · E0B4" }],
  "edges": [{ "from": "user_id", "to": "user_id", "count": 2 }] }
```
- `edges` = delegări agregate din `task_assignments` (cine către cine, de câte ori).
- `fingerprint` = primii 6 octeți SHA-256 peste cheia publică (spec §5).
- **„verificat” NU vine de la server**: e starea locală a key pinning-ului de pe telefon.

### `GET /graph?task_id=…` ✅
Cercul unui task: `{ "classification", "key_version", "key_holders": [], "former_holders": [], "chain": [ChainNode], "delegation_count", "delegation_limit", "closed" }`.

Echipa folosește aceleași noduri (`GET /graph`), plus `GET /tasks?view=overdue` pentru contorul „Întârziate”.

---

## 5. Notificări (E5)

| Endpoint | Stare |
|---|---|
| `GET /notifications?since=<ISO>&limit=100` | ✅ cele mai noi primele; `since` = doar cele create după (reconectare) |
| `POST /notifications/{id}/read` | ✅ 204; notificarea altcuiva → 404 |
| `POST /notifications/read-all` | ✅ `{ "updated": 3 }` |
| `WS /ws` (JWT la conectare) | ✅ vezi mai jos |

```json
{ "id": "…", "event_id": "…", "type": "task.completed", "task_id": "…|null",
  "actor": { "id": "…", "name": "Ana Popescu", "type": "human", "role": "leader", "clearance": "secret" },
  "body": "Taskul delegat de tine lui Mihai e finalizat",
  "created_at": "…", "read_at": null,
  "seal_verified": true,
  "receipts": [{ "user": {…}, "read_at": "…|null" }] }
```
- `body` e **adaptat rolului destinatarului** (spec §8): „Taskul tău a fost aprobat”, „Taskul delegat de tine lui Mihai e finalizat”, „Un task din grupul tău e finalizat”.
- `receipts` apare doar pe notificarea celui care a delegat: cine dintre ceilalți destinatari ai aceluiași eveniment a citit-o (confirmare de citire).
- `seal_verified` = semnătura Ed25519 a acțiunii a fost validată de server („sigiliu verificat”).
- Tipuri folosite acum: `task.assigned`, `task.accepted`, `task.refused`, `task.submitted`, `task.approved`, `task.completed`, `task.parent_completed`, `task.deadline_warning`, `device.revoked`, `sentinel.alert`.
- **WS**: mesaj `{ "type": "notification.new", "notification": {…} }`. Aplicația reîmprospătează centrul de notificări, coboară notificarea „pe fir” și, dacă e în fundal, afișează o notificare locală. La reconectare cere `GET /notifications`.

### Cine primește ce (serverul, `app/notifications/service.py`)

| Eveniment | Destinatari · mesaj |
|---|---|
| `task.assigned` | executantul: „Ai primit un task nou de la Ana” |
| `task.accepted` / `task.refused` | cine i-a delegat: „Mihai a acceptat / a refuzat taskul delegat de tine” |
| `task.submitted` | cine a delegat + liderul grupului: „Mihai a trimis rezultatul la revizuire” |
| finalizare | **tot lanțul** (creator, cei care au delegat, executanți, liderul grupului), pe rol: executantul `task.approved` „Taskul tău a fost aprobat de Ana”; cine a delegat `task.completed` „Taskul delegat de tine lui Mihai e finalizat” (+ `receipts`); liderul „Un task din grupul tău e finalizat”. Cel care a aprobat primește rândul deja citit (ca să vadă confirmările), fără push. |
| `task.parent_completed` | lanțul părintelui + lanțurile tuturor subtaskurilor; creatorul vede `receipts` |
| `task.deadline_warning` | executanții activi („Termenul taskului tău e în mai puțin de 24 de ore” / „Termen depășit”) și cine le-a delegat; o singură dată pe task. Verificare la `DEADLINE_SCAN_MINUTES`. |
| `device.revoked` | proprietarul dispozitivului; dispozitivul revocat primește și `{ "type": "device.revoked", "device_id" }` pe WS, apoi conexiunea se închide cu codul 4401 |

Agenții și utilizatorii inactivi nu primesc notificări. Celelalte module **nu** apelează notificările: emit evenimente (`app/core/events.py`, secțiunea de la final), iar `app/notifications/listeners.py` le transformă în rânduri (în aceeași tranzacție) și în push pe WebSocket (după `commit`). `seal_verified=True` în `data` aprinde „sigiliul verificat”. `task.started`, `task.sent_back`, `task.cancelled`, `task.withdrawn`, `task.rekeyed`, `skill.changed` nu au încă notificare (aplicația nu are tip pentru ele).

### `WS /ws`
1. Conectare la `wss://…/ws`. Token-ul: antetul `Authorization: Bearer <access>` **sau** primul mesaj `{ "type": "auth", "token": "<access>" }` în maximum 10 s (nu în URL: ar ajunge în loguri).
2. Server → `{ "type": "ready", "unread": 3 }`. Eroare de autentificare → `{ "type": "error", "code": "device_revoked", "message": "…" }` și închidere cu codul **4401**.
3. Server → `notification.new` (mai sus) și `notification.receipt` `{ "event_id", "user_id", "read_at" }` (cineva a citit o notificare la care ai `receipts`).
4. Client → `{ "type": "ping" }` → `{ "type": "pong" }`. Serverul reverifică dispozitivul la fiecare minut; tokenul expirat nu închide conexiunea deja autentificată.
5. La reconectare: `GET /notifications?since=<created_at-ul celei mai noi notificări primite>`.

---

## 6. Acasă (E6)

`GET /home` ⬜ (spec §16) trebuie să conțină cel puțin:
```json
{ "stats": { "in_folder": 5, "to_approve": 4, "delegated_today": 0 },
  "activity": [{ "id": "…", "actor": {…}, "text": "a delegat un task lui Mihai", "at": "…" }] }
```
`activity` vine din audit. Textul nu conține titluri în clar; titlul îl pune aplicația local dacă are cheia.

---

## 7. Puncte de integrare pentru criptare (E2)

Aplicația are nevoie de un modul `mobile/src/crypto/` (de scris în E2) cu cel puțin:

| Funcție | Unde o folosește UI-ul |
|---|---|
| `generateIdentity()` → chei publice + backup criptat cu parola | Înregistrare |
| `restoreIdentity(password, backup)` | Login pe telefon nou |
| `openTaskKey(envelope)` → `task_key` | Orice ecran care afișează un task |
| `decryptField(ciphertext, nonce, taskKey, taskId)` | titluri, descriere, note, rezultat |
| `sealTask(fields)` → `encrypted_*` + envelope pentru creator | Task nou, Împărțire |
| `wrapKeyFor(taskKey, recipientPublicKeys)` → envelope | Delegare, Aprobări, Pânza (drag pe nod) |
| `fingerprint(publicKey)` | Pânza, Echipă, Profil |
| `sign(payload)` | toate acțiunile sensibile (E7) |

Locul unde se leagă de UI: clientul real (`mobile/src/api/http.ts`) decriptează imediat după `fetch`. Ecranele primesc deja `title` / `description` în clar, exact ca de la mock, așa că **niciun ecran nu trebuie schimbat** când intră E2.


---

## Implementat pe server – forma exactă (andyt777)

> Ce e deja pe server, cu forma reală. Clientul real (`mobile/src/api/real/client.ts`) le folosește deja.

### Task (`GET /tasks`, `GET /tasks/{id}`, răspunsul tuturor acțiunilor)
```json
{ "id": "…", "parent_id": null, "group_id": "…|null", "creator_id": "…",
  "status": "nou|acceptat|in_lucru|in_revizuire|finalizat|refuzat|anulat",
  "priority": "…", "classification": "…", "deadline": "ISO|null",
  "delegation_count": 1, "delegation_limit": 3, "key_version": 1, "category": "Contracte|null", "returned": false,
  "title": "base64(nonce‖ct‖tag)", "description": "base64", "result": "base64|null",
  "my_envelope": { "user_id", "key_version", "ephemeral_pub", "mlkem_ciphertext", "nonce", "ciphertext" },
  "assignments": [{ "id", "assignee_id", "assignee_name", "assignee_type", "group_id", "delegated_by",
                    "status": "pending|accepted|refused|withdrawn|delegated", "created_at",
                    "refusal_reason": "base64|null", "handoff_note": "base64|null" }],
  "progress": { "done": 1, "total": 2 },
  "key_holders": ["user_id"], "former_holders": ["user_id"], "circle_closed": false,
  "rekey_recipients": ["user_id"] /* doar când "rekey" e permis */,
  "allowed_actions": ["acceptat","refuzat","in_lucru","in_revizuire","finalizat","anulat","split","delegate","rekey"],
  "subtasks": [{ "id", "status", "classification", "deadline", "assignee_name", "i_have_key" }] /* doar în detaliu */ }
```
- `view`: `all | mine | created | group | overdue | folder`.
- Câmpurile criptate sunt `nonce(12) ‖ ciphertext ‖ tag(16)` în base64, într-o singură valoare (nu `nonce_*` separat).
- Starea unei atribuiri `delegated` = a delegat mai departe (rămâne în lanț). În UI se poate afișa ca „accepted”.

### Acțiuni
| Endpoint | Corp |
|---|---|
| `PATCH /tasks/{id}/status` | `{ "status": "acceptat|refuzat|in_lucru|in_revizuire|finalizat|anulat", "reason?": "base64 criptat", "result?": "base64 criptat" }` – `allowed_actions` spune ce e permis acum |
| `POST /tasks/{id}/delegate` | `{ "to_user_id" | "to_group_id", "envelopes": [Envelope], "handoff_note?": "base64 criptat", "proposal_id?" }` |
| `POST /tasks/{id}/delegations/{assignment_id}/withdraw` | – (doar delegări neacceptate) |
| `POST /tasks/{id}/rekey` | `{ "key_version": n+1, "title", "description", "result?", "envelopes": [Envelope pentru rekey_recipients] }` |
| `POST /tasks` / `POST /tasks/{id}/subtasks` | ca în E2/E3 + `"category?": "Contracte"`; subtaskul cere `assignee_id` |

### Dispecer
- `GET /tasks/{id}/delegation-candidates[?category=…]` → `{ "best": Candidat|null, "alternatives": [Candidat], "ineligible": [{ "user", "reason" }], "weights": { "skills", "load", "approval", "has_key" } }`
- `GET /dispatch/proposals` → `[{ "id", "task_id", "status": "pending", "auto": bool, "created_at", "ranking": { …ca mai sus } }]`
- `approval_rate` poate fi `null` (fără istoric).

### Competențe și clearance
`GET /skills` · `GET /users/{id}/skills` · `PUT /users/{id}/skills` `[{ "skill": "Contracte", "level": 1..3 }]` (manager / liderul grupului) · `POST /users/me/skills/propose` · `POST /users/{id}/skills/{skill_id}/approve` · `PATCH /users/{id}/clearance` `{ "clearance" }` (doar manager)

### Pânza
- `GET /graph` → `{ "nodes": [{ "user", "load", "active_tasks", "approval_rate|null", "skills", "fingerprint" }], "edges": [{ "from", "to", "count" }] }` – încărcarea și rata de aprobare sunt 0/null pentru membri (date personale, doar manager/lider).
- `GET /graph?task_id=…` → `{ "task_id", "classification", "key_version", "key_holders", "former_holders", "chain": [ChainNode în snake_case], "delegation_count", "delegation_limit", "closed" }`

## Evenimente pentru notificări (`notifications.emit`) – stabilit Andy ↔ David

Taskurile, delegarea, dispozitivele și competențele **emit** evenimente prin `backend/app/core/events.py`.
Notificările și WebSocket-ul doar **ascultă** – nimeni nu scrie în folderul celuilalt.

```python
from app.core import events
from app.tasks.participants import participants, ChainRole   # tot lanțul unui task, cu rolurile

@events.in_transaction            # în aceeași tranzacție cu acțiunea: rândurile din `notifications`
async def store(session, ev): ...  # se salvează împreună cu acțiunea, sau deloc

@events.after_commit              # doar după ce acțiunea s-a salvat: push pe WebSocket
async def push(ev): ...
```
`Event`: `type`, `task_id`, `actor_id`, `target_ids` (pe cine privește direct), `data`, `at`, `id`. **Fără conținut în clar.**

| `type` | Când | `target_ids` | `data` |
|---|---|---|---|
| `task.assigned` | task de grup creat (→ lider), subtask creat (→ executant) | noul executant | `parent_id?` |
| `task.delegated` | delegare | noii executanți | `group_id`, `delegation_count`, `by_dispatcher` |
| `task.accepted` · `task.refused` · `task.started` · `task.submitted` | executantul își mută taskul | cine i-a delegat taskul | `from`, `to` |
| `task.sent_back` | revizorul îl trimite înapoi la lucru | cine i-a delegat | `from`, `to` |
| `task.approved` + `task.completed` | aprobare | cine i-a delegat | – (pentru „tot lanțul” folosește `participants()`) |
| `task.parent_completed` | taskul principal s-a închis automat | – (folosește `participants()`) | `subtasks_done` |
| `task.cancelled` · `task.withdrawn` · `task.rekeyed` | anulare (și în cascadă) · retragere · închiderea cercului | – / destinatarul retras / cine păstrează cheia | `cascade_from?` · – · `key_version`, `removed` |
| `device.revoked` | dispozitiv revocat | proprietarul | `device_id` |
| `skill.changed` | nivel schimbat automat | utilizatorul (anunță liderul) | `skill_id`, `from`, `to` |

`participants(session, task)` → `{user_id: {creator | delegator | executor | leader}}`, pentru mesajele pe rol din spec §8
(„Taskul tău a fost aprobat”, „Taskul delegat de tine lui Mihai e finalizat”, „Un task din grupul tău e finalizat”).
