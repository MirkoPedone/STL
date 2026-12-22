# STL Workbench — Da Foto a Modello `.STL` per Stampa 3D

Webapp locale con doppia pipeline reale (nessun mock e nessun abbonamento a pagamento) per generare modelli 3D pronti per gli slicer (**Bambu Studio**, **OrcaSlicer**, **PrusaSlicer**, **Cura**):

- **1. Foto → 3D Organico (Image-to-3D):** caricamento drag & drop di 1–4 foto, pre-check qualità opzionale con **Gemini API** e ricostruzione mesh tramite **Hugging Face Spaces** pubblici (`tencent/Hunyuan3D-2`, `tencent/Hunyuan3D-2mv`, `trellis-community/TRELLIS`, `microsoft/TRELLIS.2` o qualsiasi Space Gradio personalizzato) con gestione in tempo reale della coda ZeroGPU.
- **2. Pezzo Tecnico / CAD (Foto + Misure → Solido):** analisi multimodale di 1–3 foto + quote reali in millimetri con **Gemini API**, generazione di geometria solida chiusa (CSG `@jscad/modeling`) eseguita nel browser, mini-chat iterativa per rifinire fori/spessori/smussi e vista ispezionabile/modificabile del codice generato.
- **Viewer 3D Z-up & Export `.STL` binario:** piatto di stampa millimetrico configurabile, lettura live del bounding box (`X × Y × Z` in mm), riscalatura proporzionale su un asse target, allineamento automatico a `Z = 0`, importazione locale di file `.glb`/`.stl`/`.obj`/`.ply` ed esportazione `.STL` binaria client-side.

---

## Avvio rapido in 5 passaggi

1. **Installa le dipendenze** (richiede Node.js 20+):
   ```bash
   npm install
   ```

2. **Ottieni la chiave gratuita Gemini API** (nessuna carta richiesta):
   Vai su [Google AI Studio — API Keys](https://aistudio.google.com/apikey) e clicca **Create API key**.

3. **(Opzionale) Ottieni un token gratuito Hugging Face** per avere priorità e più quota gratuita sulle GPU condivise ZeroGPU:
   Vai su [Hugging Face — Access Tokens](https://huggingface.co/settings/tokens) e crea un token di tipo **Read** (`hf_...`).

4. **Crea il file `.env`** copiando il template incluso:
   ```bash
   cp .env.example .env
   ```
   Inserisci `GEMINI_API_KEY=...` (e opzionalmente `HF_TOKEN=hf_...`) dentro `.env`.

5. **Avvia frontend + backend in locale**:
   ```bash
   npm run dev
   ```
   Apri **`http://localhost:5173`** nel browser (il backend API gira automaticamente su `http://localhost:3001`).

> **Test rapido senza API:** puoi trascinare subito nel Viewer 3D qualsiasi file `.stl` o `.glb` locale (incluso il file di prova `examples/staffa_L_60x35x40mm.stl`) per testare piatto, riscalatura in mm, orientamento ed esportazione `.STL` binaria.

---

## STL Workbench v2 (`v2/`) — Agente CAD B-Rep + Multi-Piatto

Nella cartella [`v2/`](v2/README.md) è disponibile la nuova versione agentica basata su **tool loop Gemini**, kernel CAD B-Rep **`build123d` (OpenCASCADE)** con export **`.STL` + `.STEP` + `.3MF` multi-piatto**, ispezione visiva automatica su scheda a 4 viste e gestione automatica dei piatti stile Bambu Studio (`cd v2 && npm run dev` su `http://localhost:5174`).
