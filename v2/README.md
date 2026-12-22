# STL Workbench v2 — Agente CAD B-Rep Autonomo

Versione 2 di STL Workbench basata su un **agente CAD autonomo con tool loop** (`@google/genai` function calling), vero kernel CAD B-Rep industriale (**`build123d` / OpenCASCADE** in Python) e **gestione automatica multi-piatto stile Bambu Studio**.

## Funzionalità principali
- **Workflow agentico autonomo**: l'agente analizza la specifica (chiede chiarimenti se rileva conflitti o misure fuori piatto), consulta standard meccanici/FDM, scrive codice parametrico `build123d`, compila `.STL` + `.STEP`, esegue metrologia `trimesh`, genera una **Scheda di Ispezione a 4 viste** (Isometrica, Pianta X–Y, Sezione Trasversale X–Z, Vista Laterale Y–Z), la **esamina visivamente** e si auto-corregge prima di consegnare.
- **Gestione automatica multi-piatto (stile Bambu Studio)**: packing 2D MaxRects con auto-rotazione `0° / 90°`, centraggio su ogni piatto, creazione automatica di `Piatto 1`, `Piatto 2`, … al cambio stampante (`180×180`, `256×256`, `350×320 H2D`, `300×300`, `400×400`), duplicazione copie, spostamento tra piatti e azione rapida per far tagliare all'agente i pezzi fuori misura con incastri FDM.
- **Export multi-formato**: `.STL` e `.STEP` B-Rep per singola parte, `.STL` per singolo piatto, assieme completo `.STEP` e **`.3MF` multi-piatto** pronto per Bambu Studio.
- **Editor Python parametrico integrato**: modifica diretta delle quote `build123d` con ricompilazione in 1 click di `.STL`, `.STEP` e scheda 4 viste.

## Avvio rapido

Usa automaticamente `GEMINI_API_KEY` dal file `../.env` del progetto padre (oppure puoi inserirla dal pulsante **Chiavi API** nella UI).

```bash
cd v2
npm install
npm run dev
```

- **Frontend Web**: `http://localhost:5174`
- **Backend Agent API**: `http://localhost:3002`

## Setup ambiente Python B-Rep (Python 3.11 / 3.12)

```bash
cd v2
python3.12 -m venv .venv
.venv/bin/pip install -r requirements.txt
```
