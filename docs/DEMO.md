# Demo REȚEAUA (10–15 minute)

## Pregătire

```bash
cp .env.example .env              # secrete: POSTGRES_PASSWORD, APP_DB_PASSWORD, JWT_SECRET, SCRIB_STORAGE_KEY
docker compose up -d --build      # db + migrate + api + backup
curl http://localhost:8000/health # {"status":"ok","database":"ok"}
cd mobile && npx expo start       # două dispozitive: emulatorul (Ana, lider) și al doilea telefon (Mihai, membru)
```
- Pentru un telefon fizic, API-ul trebuie expus prin HTTPS (tunel), iar `EXPO_PUBLIC_API_URL` setat la adresa tunelului.
- Conturile și datele demo se încarcă din seed (`scripts/demo-reset.sh`, în pregătire de echipă). **Toate datele demo sunt sintetice.**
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
