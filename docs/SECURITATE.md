# Securitatea REȚEAUA

## 1. Criptarea end-to-end (criteriul 11)

| Algoritm | Standard | Folosit pentru |
|---|---|---|
| AES-256-GCM | FIPS 197, SP 800-38D | conținutul taskurilor, envelope-uri, backup-ul cheilor |
| ECDH P-256 | SP 800-56A | schimb de chei clasic |
| **ML-KEM-768** | **FIPS 203** | schimb de chei **post-cuantic** |
| HKDF-SHA256 | SP 800-56C | combinarea secretelor, separarea cheilor |
| PBKDF2-HMAC-SHA256, 600 000 iterații | SP 800-132 | cheile derivate din parolă |
| Ed25519 | FIPS 186-5 | semnături |

- **256 de biți** (cerința minimă: 128).
- **Schemă hibridă:** cheia taskului e împachetată cu `HKDF(ss_ECDH ‖ ss_ML-KEM)` – rămâne sigură dacă **oricare** dintre cei doi algoritmi rezistă („harvest now, decrypt later”). Test: cu un singur secret corect, pachetul nu se deschide.
- **Parola nu ajunge la server:** PBKDF2 → HKDF → `auth_key` (la server, hash-uit cu argon2id) și `backup_key` (nu părăsește telefonul).
- **Date asociate (AAD)** leagă fiecare text criptat de task, câmp, versiunea cheii, clasificare și creator: nu poate fi mutat sau retrogradat de server.
- Bibliotecile (`@noble/*`) sunt auditate public, dar **nu sunt module certificate FIPS 140-3**.
- Demonstrație: `./scripts/show_db.sh` arată ce stochează serverul (doar text criptat).

## 2. Model de amenințări (STRIDE)

| Amenințare | Exemplu | Control | Unde |
|---|---|---|---|
| **S**poofing – falsificarea identității | parolă ghicită, token furat, server care fabrică acțiuni | argon2id + rate limit 5/min; JWT 15 min legat de dispozitiv; refresh opac rotit, reutilizarea închide sesiunea; semnături Ed25519 pe acțiuni | `auth/service.py`, `core/security.py`, `core/rate_limit.py`, `core/signatures.py` |
| **T**ampering – alterarea datelor | modificarea unui task sau a jurnalului | AES-GCM cu AAD; semnătura conținutului verificată pe telefon; audit append-only (rol fără UPDATE/DELETE + trigger) cu lanț de hash-uri | `mobile/src/crypto/box.ts`, `audit/service.py`, migrarea `0002` |
| **R**epudiation – negarea unei acțiuni | „n-am aprobat eu” | fiecare acțiune în auditul înlănțuit; semnătura Ed25519 salvată în `signatures` și în audit | `audit/`, `core/signatures.py` |
| **I**nformation disclosure | serverul sau o copie a bazei citesc taskurile; IDOR | E2E (serverul nu are nicio cheie de task); acces doar cu envelope pe versiunea curentă (403 altfel, și pentru id-uri inexistente); UUID-uri aleatoare; date personale (încărcare, rată) doar manager/lider | `tasks/router.py`, `core/authz.py` |
| **D**enial of service | cădere DB, brute force | rate limit; `/health`; repornire automată; backup periodic + `restore.sh` | `docker-compose.yml`, `scripts/` |
| **E**levation of privilege | membru care aprobă propria muncă, lider care preia alt grup, API compromis | `authorize()` central, default deny, separarea responsabilităților; API fără credențiale de owner; migrări în container separat | `core/authz.py`, `docker-compose.yml` |

## 3. OWASP Mobile Top 10 (2024)

| Risc | Cum îl tratăm |
|---|---|
| Improper Credential Usage | fără secrete în cod; parola nu pleacă de pe telefon; tokenuri în Keychain / Keystore |
| Inadequate Supply Chain Security | versiuni fixate; `pip-audit` / `npm audit` rulate (doar 3 vulnerabilități moderate în unelte de build Expo) |
| Insecure Authentication / Authorization | toate deciziile pe server (`authorize()`); revocarea dispozitivului are efect imediat |
| Insufficient Input/Output Validation | Pydantic pe toate intrările; dimensiuni exacte pentru chei și envelope-uri; mesaje de eroare fără detalii interne |
| Insecure Communication | HTTPS + WSS prin tunel în demo; HSTS; conținutul e oricum criptat E2E |
| Inadequate Privacy Controls | metadate minime; notificări cu corp generic; câmpuri confidențiale fără autocorectare / autofill |
| Insufficient Binary Protections | – (în afara scope-ului hackathonului; vezi §6) |
| Security Misconfiguration | serverul refuză să pornească cu secrete placeholder; `/docs` oprit în producție; porturi doar pe localhost |
| Insecure Data Storage | cheile private doar în Keychain / Keystore („this device only”), șterse la logout / revocare; nimic în clar pe disc |
| Insufficient Cryptography | algoritmi NIST, 256 biți, hibrid post-cuantic; implementarea verificată în teste față de WebCrypto și vectori oficiali |

## 4. Riscuri specifice agenților AI

| Risc | Control |
|---|---|
| **Prompt injection prin documente** (Spider / Scrib citesc text controlat de alții) | agenții nu au unelte și nu pot executa acțiuni; ieșirea e JSON validat; orice rezultat trece prin aprobarea unui om |
| **Abuz de privilegii ale agenților** | agentul primește cheia doar pentru taskurile delegate explicit lui; nu poate delega și nu poate aproba (`authorize()`); pierde accesul la închiderea cercului |
| **Decizii AI asupra accesului** | niciun LLM nu decide accesul sau atribuirea: autorizarea și Dispecerul sunt deterministe și auditate |
| **Date trimise la furnizorul AI** | spus deschis: audio-ul ședinței și documentele ajung la Gemini; transcrierile sunt sigilate la stocare cu o cheie ținută doar de procesul Scrib |

## 5. Audituri de securitate făcute în timpul dezvoltării

Fiecare etapă importantă a primit o revizuire de securitate independentă; toate constatările relevante au fost rezolvate și fixate cu teste:
- **autentificare:** API-ul nu mai deține credențialele owner-ului bazei; reutilizarea refresh token-ului închide și access token-ul; secrete placeholder refuzate;
- **criptare:** serverul nu mai primește parola; clasificarea și creatorul legate în AAD;
- **taskuri:** limitele liderilor; separarea responsabilităților;
- **delegare:** doar cine rămâne în cerc poate genera cheia nouă; limita de 3 nu poate fi ocolită prin retrageri; telefonul verifică local deciziile automate ale serverului.

## 6. Ce NU protejăm (spus deschis)

1. **Metadatele** sunt vizibile serverului: clasificare, stare, termen, cine e în lanț, când. Lungimea textului se deduce din lungimea textului criptat.
2. **Parole slabe:** cine fură baza poate încerca să ghicească parola (cost: 600 000 iterații PBKDF2 pe încercare).
3. **Înlocuirea cheilor publice de către un server compromis**, până la verificarea amprentei prin QR (key pinning – dezvoltare ulterioară).
4. **Agenții AI** decriptează pe server taskurile delegate explicit lor.
5. **Fără forward secrecy per mesaj:** o cheie privată furată deschide taskurile vechi din cercul ei.
6. **Semnăturile** sunt verificate pe server când sunt trimise, dar nu sunt încă obligatorii (`SIGNATURES_REQUIRED`), iar semnăturile nu sunt post-cuantice (ML-DSA – dezvoltare ulterioară).
7. **Ștergerea ultimelor evenimente** din audit nu e detectabilă doar prin lanț (lipsește o ancoră externă a ultimului hash).
8. **Telefon compromis** (root, malware) și protecția binarului.
9. **Memoria JavaScript:** cheile sunt suprascrise după folosire, dar JS nu garantează că nu rămân copii.
