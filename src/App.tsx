import React, { useEffect, useState } from 'react';
import type * as THREE from 'three';
import { Box, CheckCircle2, Compass, Layers, Sparkles, AlertCircle } from 'lucide-react';
import type { ApiConfigStatus, AppMode } from './types';
import { fetchApiStatus } from './lib/apiClient';
import { OrganicModePanel } from './components/OrganicModePanel';
import { CadModePanel } from './components/CadModePanel';
import { Viewer3DPanel } from './components/Viewer3DPanel';

export const App: React.FC = () => {
  const [mode, setMode] = useState<AppMode>('organic');
  const [apiStatus, setApiStatus] = useState<ApiConfigStatus | null>(null);
  const [backendOffline, setBackendOffline] = useState<boolean>(false);

  const [activeGeometry, setActiveGeometry] = useState<THREE.BufferGeometry | null>(null);
  const [modelName, setModelName] = useState<string>('modello_3d');
  const [modelSourceLabel, setModelSourceLabel] = useState<string | null>(null);
  const [autoScaledNotice, setAutoScaledNotice] = useState<boolean>(false);

  useEffect(() => {
    let mounted = true;
    fetchApiStatus()
      .then((status) => {
        if (mounted) {
          setApiStatus(status);
          setBackendOffline(false);
        }
      })
      .catch(() => {
        if (mounted) setBackendOffline(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleModelGenerated = (
    nextGeom: THREE.BufferGeometry,
    nextName?: string,
    nextSource?: string,
    showAutoScaled?: boolean
  ) => {
    setActiveGeometry((prev) => {
      if (prev && prev !== nextGeom) {
        prev.dispose();
      }
      return nextGeom;
    });
    if (nextName) setModelName(nextName);
    if (nextSource !== undefined) setModelSourceLabel(nextSource);
    if (showAutoScaled !== undefined) setAutoScaledNotice(showAutoScaled);
  };

  const handleViewerGeometryChange = (
    nextGeom: THREE.BufferGeometry,
    nextName?: string,
    nextSource?: string,
    clearNotice?: boolean
  ) => {
    setActiveGeometry((prev) => {
      if (prev && prev !== nextGeom) {
        prev.dispose();
      }
      return nextGeom;
    });
    if (nextName) setModelName(nextName);
    if (nextSource) setModelSourceLabel(nextSource);
    if (clearNotice) setAutoScaledNotice(false);
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand-title">
          <Box size={22} className="brand-icon" aria-hidden="true" />
          <div>
            <h1>STL Workbench</h1>
            <span className="brand-subtitle">Foto → Mesh 3D &amp; CAD Parametrico per Stampa 3D</span>
          </div>
        </div>

        {/* Mode Switcher */}
        <nav className="mode-switcher" aria-label="Modalità di generazione 3D">
          <button
            type="button"
            className={`mode-tab ${mode === 'organic' ? 'active' : ''}`}
            aria-pressed={mode === 'organic'}
            onClick={() => setMode('organic')}
          >
            <Sparkles size={15} aria-hidden="true" />
            <span>1. Foto → 3D Organico</span>
          </button>
          <button
            type="button"
            className={`mode-tab ${mode === 'cad' ? 'active' : ''}`}
            aria-pressed={mode === 'cad'}
            onClick={() => setMode('cad')}
          >
            <Compass size={15} aria-hidden="true" />
            <span>2. Pezzo Tecnico / CAD</span>
          </button>
        </nav>

        {/* API Status Indicators */}
        <div className="api-status-pills" aria-label="Stato configurazione API">
          {backendOffline ? (
            <span className="env-pill pill-err">
              <AlertCircle size={13} aria-hidden="true" /> Backend offline (:3001)
            </span>
          ) : (
            <>
              <span className={`env-pill ${apiStatus?.hasGeminiKey ? 'pill-ok' : 'pill-warn'}`}>
                {apiStatus?.hasGeminiKey ? (
                  <CheckCircle2 size={13} aria-hidden="true" />
                ) : (
                  <AlertCircle size={13} aria-hidden="true" />
                )}
                <span>Gemini API: {apiStatus?.hasGeminiKey ? 'Attiva' : 'Non configurata'}</span>
              </span>
              <span className={`env-pill ${apiStatus?.hasHfToken ? 'pill-ok' : 'pill-neutral'}`}>
                <Layers size={13} aria-hidden="true" />
                <span>HF Token: {apiStatus?.hasHfToken ? 'Attivo' : 'Free Anonimo'}</span>
              </span>
            </>
          )}
        </div>
      </header>

      <main className="workbench-main">
        {/* Left Control Column */}
        <aside className="control-sidebar" aria-label="Configurazione input e generazione">
          <div className="sidebar-mode-intro">
            {mode === 'organic' ? (
              <>
                <h2>Foto → 3D Organico (Image-to-3D)</h2>
                <p>
                  Ideale per miniature, statue, oggetti artistici e forme libere tramite Hugging Face Spaces gratuiti.
                </p>
              </>
            ) : (
              <>
                <h2>Pezzo Tecnico / CAD (Foto + Misure)</h2>
                <p>
                  Ideale per staffe, supporti, boccole, ganci e ricambi funzionali in scala millimetrica esatta.
                </p>
              </>
            )}
          </div>

          <div hidden={mode !== 'organic'}>
            <OrganicModePanel
              apiStatus={apiStatus}
              onModelGenerated={handleModelGenerated}
            />
          </div>

          <div hidden={mode !== 'cad'}>
            <CadModePanel
              apiStatus={apiStatus}
              onModelGenerated={handleModelGenerated}
            />
          </div>
        </aside>

        {/* Right 3D Print Plate & STL Export Area */}
        <Viewer3DPanel
          geometry={activeGeometry}
          modelName={modelName}
          modelSourceLabel={modelSourceLabel}
          autoScaledNotice={autoScaledNotice}
          onGeometryChange={handleViewerGeometryChange}
        />
      </main>
    </div>
  );
};
