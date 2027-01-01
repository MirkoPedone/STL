export interface CadSkillDef {
  command: string;
  label: string;
  badge: string;
  description: string;
  template: string;
}

export const CAD_SKILLS: CadSkillDef[] = [
  {
    command: '/segnalibro-ams',
    label: 'Segnalibro Multicolore a Filo (AMS)',
    badge: '2 foto · .3MF',
    description:
      'Un solo oggetto .3MF embedded: Base (Estrusore 1) + Foto 1 fronte e Foto 2 retro a filo (Estrusore 2), con semplificazione opzionale per ugello 0.4 mm.',
    template: '/segnalibro-ams 50x150x2mm con Foto 1 sul fronte e Foto 2 sul retro, semplifica per ugello 0.4mm',
  },
  {
    command: '/da-3mf',
    label: 'Clona struttura da .3MF / .STL allegato',
    badge: 'Template 3D',
    description:
      'Usa le dimensioni, spessore e livello intarsi del .3MF/.STL allegato e sostituisce solo i disegni con Foto 1 / Foto 2.',
    template: '/da-3mf usa il file 3D allegato come base/riferimento e sostituisci i disegni con Foto 1 e Foto 2',
  },
  {
    command: '/silhouette',
    label: 'Sagoma 2D → STL pezzo unico',
    badge: '1 foto · Traforata',
    description:
      'Vettorializza fedelmente una sagoma/logo/moto (Foto 1) in un unico pezzo robusto con micro-ponticelli automatici.',
    template: '/silhouette Foto 1 larghezza 165mm spessore 2mm in pezzo unico',
  },
  {
    command: '/rilievo',
    label: 'Targhetta / Portachiavi in rilievo',
    badge: 'Foto o Anime',
    description:
      'Base piena (sagomata o rettangolare) con disegno in rilievo sopra; estrae automaticamente le linee anche da illustrazioni a colori.',
    template: '/rilievo Foto 1 su base arrotondata spessore totale 2.4mm',
  },
  {
    command: '/segnalibro-2meta',
    label: 'Segnalibro 2 metà piatte da incollare',
    badge: 'Monocolore',
    description:
      'Esporta Fronte (Foto 1) e Retro (Foto 2) come 2 metà piatte su Z=0 con rilievo nitido su entrambi i lati, zero supporti.',
    template: '/segnalibro-2meta 50x150mm spessore totale 2mm con Foto 1 fronte e Foto 2 retro',
  },
  {
    command: '/meccanico',
    label: 'Pezzo meccanico B-Rep (build123d)',
    badge: 'Quote mm · STEP',
    description:
      'Progetta staffe, custodie, incastri con gioco FDM, fori M2–M8, inserti termici e assiemi multi-parte con verifica 4 viste.',
    template: '/meccanico ',
  },
  {
    command: '/modifica',
    label: 'Modifica chirurgica versione attuale',
    badge: 'Solo delta',
    description:
      'Modifica solo la quota o dettaglio richiesto partendo dalla versione corrente, senza toccare il resto del modello.',
    template: '/modifica ',
  },
  {
    command: '/da-versione',
    label: 'Riprendi o combina versione precedente (vN)',
    badge: 'Storico v1..vN',
    description:
      'Cita una o più versioni della chat (es. v3, v7) per recuperarne quote, codice, foto usate e scheda 4 viste o combinarle.',
    template: '/da-versione riprendi la base di v4 ma ',
  },
];
