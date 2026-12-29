# Regole di progetto — STL Workbench (FormaLab)

## Aggiornamento automatico della sezione Skill (`/...`)
Ogni volta che viene aggiunta, estesa o migliorata una funzionalità dell'agente CAD o della webapp (anche in modo indiretto o su iniziativa dell'agente, es. nuovi tool, nuovi parametri in `kernel/`, nuovi flussi di export/import o nuove modalità di generazione):
1. Aggiorna **sempre** il catalogo UI in `src/lib/cadSkills.ts` (`CAD_SKILLS`) aggiungendo o aggiornando la relativa skill `/...` con titolo, badge, descrizione e template chiaro.
2. Mantieni allineato il mapping delle direttive in `server/agentOrchestrator.ts` (`buildSkillDirective`) così che ogni comando `/...` mostrato in UI corrisponda a una direttiva precisa e deterministica lato agente.
