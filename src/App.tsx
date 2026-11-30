import React, { useEffect, useRef, useState } from 'react';
import type * as THREE from 'three';
import { Box, CheckCircle2, Compass, Layers, Sparkles, AlertCircle } from 'lucide-react';
import type { ApiConfigStatus, AppMode, PlateObject } from './types';
import { fetchApiStatus } from './lib/apiClient';
import {
  loadStoredObjects,
  loadViewerPrefs,
  saveStoredObjects,
  saveViewerPrefs,
} from './lib/storage';
import { OrganicModePanel } from './components/OrganicModePanel';
import { CadModePanel } from './components/CadModePanel';
import { Viewer3DPanel } from './components/Viewer3DPanel';

function createObjectId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `obj-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const App: React.FC = () => {
  const [mode, setMode] = useState<AppMode>(() => loadViewerPrefs().mode);
  const [apiStatus, setApiStatus] = useState<ApiConfigStatus | null>(null);
  const [backendOffline, setBackendOffline] = useState<boolean>(false);

  const [initialStore] = useState(() => loadStoredObjects());
  const [objects, setObjects] = useState<PlateObject[]>(initialStore.objects);
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(initialStore.selectedObjectId);
  const [storageWarning, setStorageWarning] = useState<boolean>(false);
  const objectsRef = useRef<PlateObject[]>([]);
  objectsRef.current = objects;

  useEffect(() => {
    saveViewerPrefs({ mode });
  }, [mode]);

  useEffect(() => {
    const savedAll = saveStoredObjects(objects, selectedObjectId);
    setStorageWarning(!savedAll && objects.length > 0);
  }, [objects, selectedObjectId]);

  useEffect(() => {
    return () => {
      for (const obj of objectsRef.current) {
        obj.geometry.dispose();
      }
    };
  }, []);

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

  const addPlateObject = (
    nextGeom: THREE.BufferGeometry,
    nextName?: string,
    nextSource?: string,
    showAutoScaled?: boolean
  ) => {
    const newObj: PlateObject = {
      id: createObjectId(),
      name: nextName || 'modello_3d',
      sourceLabel: nextSource ?? null,
      geometry: nextGeom,
      autoScaledNotice: Boolean(showAutoScaled),
      createdAt: Date.now(),
      onPlate: true,
    };
    setObjects((prev) => [newObj, ...prev]);
    setSelectedObjectId(newObj.id);
  };

  const handleModelGenerated = (
    nextGeom: THREE.BufferGeometry,
    nextName?: string,
    nextSource?: string,
    showAutoScaled?: boolean
  ) => {
    addPlateObject(nextGeom, nextName, nextSource, showAutoScaled);
  };

  const handleUpdateSelectedGeometry = (
    nextGeom: THREE.BufferGeometry,
    nextName?: string,
    nextSource?: string,
    clearNotice?: boolean
  ) => {
    if (!selectedObjectId) {
      addPlateObject(nextGeom, nextName, nextSource, clearNotice === false);
      return;
    }

    setObjects((prev) =>
      prev.map((obj) => {
        if (obj.id !== selectedObjectId) return obj;
        if (obj.geometry !== nextGeom) {
          obj.geometry.dispose();
        }
        return {
          ...obj,
          geometry: nextGeom,
          name: nextName ?? obj.name,
          sourceLabel: nextSource ?? obj.sourceLabel,
          autoScaledNotice: clearNotice ? false : obj.autoScaledNotice,
          onPlate: true,
        };
      })
    );
  };

  const handleSelectObject = (id: string | null) => {
    if (!id) {
      setSelectedObjectId(null);
      return;
    }
    setObjects((prev) =>
      prev.map((obj) => (obj.id === id && !obj.onPlate ? { ...obj, onPlate: true } : obj))
    );
    setSelectedObjectId(id);
  };

  const handleToggleObjectOnPlate = (id: string) => {
    let nextSelected: string | null = selectedObjectId;
    setObjects((prev) =>
      prev.map((obj) => {
        if (obj.id !== id) return obj;
        const nextOnPlate = !obj.onPlate;
        if (!nextOnPlate && selectedObjectId === id) {
          const fallback = prev.find((other) => other.id !== id && other.onPlate);
          nextSelected = fallback ? fallback.id : null;
        } else if (nextOnPlate) {
          nextSelected = id;
        }
        return { ...obj, onPlate: nextOnPlate };
      })
    );
    setSelectedObjectId(nextSelected);
  };

  const handleDeleteObject = (id: string) => {
    const target = objects.find((obj) => obj.id === id);
    if (target) {
      target.geometry.dispose();
    }
    const remaining = objects.filter((obj) => obj.id !== id);
    setObjects(remaining);
    if (selectedObjectId === id) {
      const nextOnPlate = remaining.find((obj) => obj.onPlate);
      setSelectedObjectId(nextOnPlate ? nextOnPlate.id : null);
    }
  };

  const handleClearHistory = () => {
    for (const obj of objects) {
      obj.geometry.dispose();
    }
    setObjects([]);
    setSelectedObjectId(null);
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
          objects={objects}
          selectedObjectId={selectedObjectId}
          storageWarning={storageWarning}
          onAddObject={addPlateObject}
          onUpdateSelectedGeometry={handleUpdateSelectedGeometry}
          onSelectObject={handleSelectObject}
          onToggleObjectOnPlate={handleToggleObjectOnPlate}
          onDeleteObject={handleDeleteObject}
          onClearHistory={handleClearHistory}
        />
      </main>
    </div>
  );
};
