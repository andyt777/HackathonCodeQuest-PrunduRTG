# Demo REȚEAUA (10–15 minute)

## Pregătire

```bash
cp .env.example .env              # secrete: POSTGRES_PASSWORD, APP_DB_PASSWORD, JWT_SECRET, SCRIB_STORAGE_KEY
docker compose up -d --build      # db + migrate + api + backup
curl http://localhost:8000/health # {"status":"ok","database":"ok"}
cd mobile && npx expo start       # două dispozitive: emulatorul (Ana, lider) și al doilea telefon (Mihai, membru)
```
- Pentru un telefon fizic, API-ul trebuie expus prin HTTPS (tunel), iar `EXPO_PUBLIC_API_URL` setat la adresa tunelului.
- Conturile și datele demo: `./scripts/demo-reset.sh` (detalii în secțiunea **Date demo** de mai jos). **Toate datele demo sunt sintetice.**
- Roluri pentru conturi create manual: `./scripts/promote.sh <email> manager|leader|member [clearance]`.

## Scenariul (urmează grila)

| # | Pas | Criterii |
|---|---|---|
| 1 | **Înregistrare** pe telefon: „Se generează cheile tale…” (P-256, ML-KEM-768, Ed25519), PBKDF2 cu bară de progres, apoi **amprenta cheii** | 2, 4, 11 |
| 2 | Maria (manager) creează grupul Juridic (lider Ana) și un task pentru grup. În terminal: `./scripts/show_db.sh` → **în baza de date e doar text criptat** | 6, 11 |
| 3 | Ana deschide taskul (se decriptează pe telefon), apasă **„Vezi ce stochează serverul”** | 11 |
| 4 | Ana **împarte** taskul în subtaskuri; **Dispecerul** recomandă cu scor și explicație („Mihai: Contracte nivel 2, are deja cheia (cerc +0)…”) | 7, originalitate |
| 5 | **Delegare** prin tragere; încercăm delegarea către cineva care l-a primit deja → mesajul „Nu poți delega cuiva care a primit deja taskul”; a patra delegare → „Taskul a fost deja delegat de 3 ori” | 7 |
| 6 | **Lanțul de delegare** deasupra cardului și pe **Pânza** (cine are cheia, cine a avut-o) | 8 |
| 7 | **Ședința cu Scrib**: înregistrare, sugestii la final, aprobate → devin subtaskuri criptate | originalitate |
| 8 | Mihai (al doilea telefon) acceptă, lucrează, trimite rezultatul (criptat); Ana aprobă ultimul subtask → **taskul principal se închide automat** → **notificarea coboară pe fir la tot lanțul** | 9, bonus |
| 9 | **Închiderea cercului**: cheia devine v2; intermediarul nu mai poate deschide taskul (pe Pânza: „fost deținător”) | 11, originalitate |
| 10 | **Revocarea** dispozitivului lui Mihai de către Ana → pe telefonul lui: acces revocat | 5 |
| 11 | **Audit**: `GET /audit/verify` → `ok`; apoi backup + restaurare live (mai jos) | 5, 10 |
| 12 | **GitHub**: branch-uri, commit-uri, README cu tabelul criteriu → fișiere | 12 |

## Comenzi utile în timpul demo-ului

```bash
./scripts/show_db.sh                 # ce vede serverul: metadate + text criptat + envelope-uri hibride
./scripts/show_db.sh <task-id>       # un singur task și envelope-urile lui

# Backup și restaurare live
ls backups/                          # dump-urile periodice
./scripts/restore.sh                 # restaurează cel mai recent backup (oprește API-ul, recreează baza, repornește)
curl http://localhost:8000/health

# Testele (dovada că regulile sunt verificate)
docker compose run --rm test         # suita backend
cd mobile && npm run test:crypto     # nucleul criptografic, comparat cu WebCrypto
```

## Dacă ceva nu merge în timpul demo-ului

| Problemă | Soluție |
|---|---|
| Telefonul nu ajunge la server | emulator: `http://10.0.2.2:8000`; telefon fizic: tunelul HTTPS |
| „Prea multe încercări” la login | rate limit 5/min/IP: așteaptă un minut sau pornește API-ul cu `RATE_LIMIT_AUTH` mai mare |
| Gemini indisponibil | Scrib folosește rezultatele din cache (`demo-data/ai-cache`) |
| Derivarea parolei durează | normal: 600 000 de iterații, intenționat costisitoare pentru un atacator |

## Date demo

Toate datele sunt **sintetice** (nume, firme, sume inventate). Se recreează oricând, de la zero:

```bash
./scripts/demo-reset.sh            # golește baza, rulează migrările, creează datele demo (~30 s)
node scripts/check-demo.ts         # verifică datele ca un telefon nou (opțional; adaugă un dispozitiv „Verificare”)
```

Cerințe: Docker pornit, `.env` completat, Node 22.6+ și `cd mobile && npm install` (scriptul folosește
exact codul de criptare al aplicației).

**Cum sunt create:** prin API, ca de pe telefoane. Cheile fiecărui utilizator se generează în
`scripts/seed-demo.ts` (P-256 + ML-KEM-768 + Ed25519), backup-ul lor e criptat cu parola, iar
conținutul taskurilor e criptat înainte să plece. Serverul primește doar text criptat. La primul
login pe telefon, aplicația recuperează cheile din backup cu parola (fluxul „telefon nou”).
Fiecare acțiune intră în audit și trimite notificările ei.

### Conturi

Parola tuturor: **`Demo-Reteaua-2026`**

| Cont | Rol | Clearance | Competențe |
|---|---|---|---|
| `maria@reteaua.demo` – Maria Georgescu | manager | secret | – |
| `ana@reteaua.demo` – Ana Popescu | lider Juridic | secret | Contracte 3, Litigii 2, Ședințe 2 |
| `mihai@reteaua.demo` – Mihai Ionescu | membru Juridic | secret | Contracte 2, Litigii 1, Baze de date 2 |
| `ioana@reteaua.demo` – Ioana Dumitru | membru Juridic | confidențial | Redactare 2, Achiziții 1 |
| `radu@reteaua.demo` – Radu Stan | lider Financiar | confidențial | Analiză financiară 3 |
| `elena@reteaua.demo` – Elena Marin | membru Financiar | confidențial | Analiză financiară 2, Analiză documente 1 |
| `andrei@reteaua.demo` – Andrei Pavel | membru Financiar | confidențial | Achiziții 2 |

Agenți (fără parolă, nu se loghează): **Spider**, **Scrib**, **Redactor**.

Două dispozitive pentru demo: **Ana** pe primul telefon/emulator, **Mihai** pe al doilea.

### Ce găsești și la ce pas din demo (spec §19) folosește

| Task | Stare | Pentru |
|---|---|---|
| **Analiza contractelor furnizor X** (confidențial, Maria → Ana) cu 4 subtaskuri: „Verifică valoarea din anexa 2” (Mihai, *finalizat*), „Verifică semnatarul contractului” (Mihai, *în revizuire*), „Redactează notificarea către furnizor” (Ioana, *în revizuire*), „Compară termenele de plată” (*anulat*) | progres 1/3 | **Pasul 8:** Ana aprobă cele două subtaskuri în revizuire → taskul principal se închide singur → Mihai primește pe fir „Taskul tău a fost aprobat de Ana” și „Taskul principal s-a închis automat”; Maria vede confirmările de citire |
| **Verificarea garanțiilor din contract** (Maria → Ana → Mihai, cu notă de predare) | Mihai a acceptat | **Pașii 3–4:** lanțul deasupra cardului și pe Pânză; Mihai deleagă lui Ioana (delegarea 2 din 3); delegarea înapoi la Ana → „Nu poți delega cuiva care a primit deja taskul” |
| **Notificare către furnizor X** (Maria → Ana) | în dosarul Anei | **Pasul 3:** Dispecerul recomandă (Ioana: Redactare 2) și delegarea prin tragere |
| **Memo intern – strategia de negociere** (*secret*) | în dosarul Anei | **Pasul 3:** Ioana (confidențial) apare la Dispecer ca neeligibilă, cu motivul |
| **Raport buget T4** (Financiar: Radu; Elena *în lucru*, Andrei *finalizat*) | în lucru | Echipa, al doilea grup |

Revocarea (pasul 9): Maria sau Ana revocă dispozitivul lui Mihai din ecranul Dispozitive → telefonul lui
Mihai primește `device.revoked` pe WebSocket și își șterge cheile.

**Înainte de prezentare rulează din nou `./scripts/demo-reset.sh`**: pașii de mai sus consumă starea demo.
