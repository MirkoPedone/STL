# FormaLab — Studio CAD AI & Multi-Piatto 3D

**FormaLab** è una workstation web di modellazione CAD parametrica guidata da agente AI, basata su **kernel B-Rep industriale (`build123d` / OpenCASCADE)**, verifica metrologica e visiva automatica su 4 viste e gestione **multi-piatto stile Bambu Studio**.

## Funzionalità principali
- **Agente CAD autonomo (Gemini + Tool Loop)**: genera codice Python `build123d`, compila in OpenCASCADE, ispeziona la stampabilità con `trimesh` (watertight, gusci, appoggio `Z=0`, sbalzi >45°/>60°) e verifica la scheda tecnica a 4 viste prima di consegnare.
- **Doppio export CAD + Stampa 3D**: `.STL` per ogni singola parte o singolo piatto, `.STEP` B-Rep nativo modificabile in Fusion 360 / SolidWorks / FreeCAD / Onshape, e **`.3MF` multi-piatto** pronto per Bambu Studio.
- **Gestione automatica Multi-Piatto**: algoritmo 2D MaxRects con rotazione automatica `0°/90°`, duplicazione copie, spostamento tra piatti, e preset stampanti Bambu Lab (`A1 mini`, `A1/P1S/X1C`, `H2D`, `300×300`, `400×400`).
- **Versioning non distruttivo & Time-Travel**: naviga liberamente tra `v1`, `v2`, `v3`... e riprendi le modifiche da qualsiasi versione passata creando un nuovo ramo `v(N+1)` senza sovrascrivere lo storico.
- **Persistenza completa al refresh**: mantiene progetto attivo, versione visualizzata, posizione di scroll della chat, cronologia prompt/bozze non inviate (`↑`/`↓`), layout dei pannelli ridimensionabili e disposizione dei piatti.

## Avvio rapido

### 1. Ambiente Python CAD (`build123d` / OpenCASCADE)
```bash
python3 -m venv .venv
./.venv/bin/pip install -r requirements.txt
```

### 2. Configurazione chiave API Gemini
Copia `.env.example` in `.env` e inserisci la tua `GEMINI_API_KEY`:
```env
GEMINI_API_KEY=AIza...
GEMINI_CAD_MODEL=gemini-3-flash-preview
```

### 3. Avvio server + interfaccia web
```bash
npm install
npm run dev
```
- **Web App**: `http://localhost:5173`
- **Backend CAD API**: `http://localhost:3002`

## Struttura del progetto
- `src/` — Frontend React + TypeScript + Three.js (Chat con Stepper live, Viewport 3D multi-piatto, Ispettore versioni/export)
- `server/` — Backend Express + orchestratore agente Gemini + persistenza progetti (`projects/`)
- `kernel/` — Strumenti Python locali (`cad_runner.py`, `mesh_inspect.py`, `render_views.py`, `standard_parts.py`)
- `public/favicon.svg` — Icona vettoriale FormaLab
