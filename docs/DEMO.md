# Date demo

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

## Conturi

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

## Ce găsești și la ce pas din demo (spec §19) folosește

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
