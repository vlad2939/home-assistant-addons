# Changelog

## 1.1.0
- **Reluare transfer întrerupt (Resume):** suport nativ de reluare pentru fișiere mari (1–5 GB) atât la upload (`X-Upload-Offset` + `GET /api/transfers/:id/status`), cât și la download (`HTTP Range 206`) pe Windows, Android și Web.
- **Indicator spațiu pe NUC:** card nou în *Setări → Clienți* care afișează dimensiunea bazei SQLite (`/data/lan_messenger.db`), spațiul ocupat în `/data/uploads` și buton rapid **Curăță fișiere expirate**.
- **Editare mesaj trimis:** click dreapta pe propriile mesaje text → **Editează mesajul**, cu actualizare live pe ambele dispozitive și etichetă discretă *„editat”*.

## 1.0.5
- Remediere detecție Android nativ (`isAndroidNativeHost` nu mai folosește apel opțional `.call()` pe obiectul JavaBridge, iar `LanAndroid` este atașat imediat în `onCreate`) — secțiunea **Rulează în fundal (Online permanent)** și **Setări baterie Android** apare acum imediat sub adresa serverului și pornește serviciul de fundal corect.
- Avatarul afișează primele 2 caractere ale numelui (ex. `Vlad - Tel` → `VL`).

## 1.0.4
- Android 12+ (`.apk`): adăugat serviciu nativ în fundal (**Foreground Service `remoteMessaging`** cu OkHttp WebSocket keep-alive) care menține telefonul **Online** permanent chiar și cu ecranul stins și afișează notificări Android reale la mesaje/fișiere noi, plus toggle dedicat în Setări și scurtătură către setările de baterie Android.

## 1.0.3
- Remediere Android: eliminată adresa implicită greșită `http://localhost` (Capacitor) și implementată **descoperirea automată a serverului în LAN** (verifică `hass`, `hass.local`, `homeassistant.local` și scanează rapid subrețeaua Wi-Fi locală pe portul `8095` în ~1–2 secunde).
- Adăugat butonul **Caută LAN** atât la prima pornire, cât și în **Setări** (disponibil pe Android și Windows).

## 1.0.2
- Adăugat sistem complet de management al clienților/dispozitivelor: tab nou **Clienți** în Setări (listă completă Online/Offline, ID scurt, ultima activitate, număr mesaje, eliminare individuală și buton rapid **Elimină offline**).
- Adăugată opțiunea **Elimină clientul (șterge definitiv)** direct din meniul contextual (click dreapta pe dispozitiv în sidebar), cu dialog de confirmare 100% custom și actualizare instant pe toate dispozitivele conectate.

## 1.0.1
- Port implicit actualizat la `8095`.
- Suport ștergere mesaj individual și curățare istoric conversație din meniul contextual.
- Interfață actualizată cu tooltip-uri custom (Dark & Light), meniu contextual complet, secțiune About în Setări și layout rafinat al barei de titlu.

## 1.0.0
- Lansare inițială Lan Messenger Server Add-on pentru Home Assistant (`amd64` / `aarch64`).
- Chat 1-la-1 WebSocket (Reply, typing indicator, confirmări ✓ / ✓✓).
- Transfer streaming fișiere până la 5 GB cu ștergere automată după descărcare și curățare periodică.
- Interfață Web/PWA 100% custom (Dark & Light + 5 culori de accent) + suport Ingress.
