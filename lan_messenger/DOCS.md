# Lan Messenger — Home Assistant Add-on

Server local pentru aplicația **Lan Messenger** (chat 1-la-1 în timp real și transfer rapid de fișiere în rețeaua locală, până la 5 GB).

## Funcționalități
- **Chat 1-la-1 real-time** prin WebSockets (cu Reply, indicator „scrie...” și confirmări `✓ / ✓✓`).
- **Transfer de fișiere până la 5 GB** (streaming direct pe disc, consum minim de RAM pe Intel NUC).
- **Curățare automată:** fișierele sunt păstrate temporar pe server și șterse imediat după ce destinatarul finalizează descărcarea (sau după termenul de expirare configurat).
- **Interfață Web / PWA integrată** + suport **Ingress** direct din bara laterală Home Assistant.
- **Bază de date portabilă SQLite** salvată persistent în `/data/lan_messenger.db`.

## Configurare

| Opțiune | Implicit | Descriere |
| :--- | :--- | :--- |
| `max_file_size_gb` | `5` | Dimensiunea maximă a unui fișier (1–50 GB). |
| `file_retention_days` | `7` | Numărul de zile după care fișierele nedescărcate sunt șterse automat. |
| `log_level` | `info` | Nivelul de logare (`debug`, `info`, `warn`, `error`). |

## Conectare clienți
- **Browser / PWA (PC, Android):** `http://<IP_HOME_ASSISTANT>:8095` (ex. `http://hass:8095`)
- **Client Windows 10/11 Portabil (`LanMessenger.exe`):** introduceți `http://hass:8095` în setări
- **Client Android (`.apk`):** introduceți `http://hass:8095` la prima pornire
