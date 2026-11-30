import React, { useEffect, useId, useRef, useState } from 'react';
import type * as THREE from 'three';
import {
  Box,
  CheckCircle2,
  Compass,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Sparkles,
  AlertCircle,
  X,
} from 'lucide-react';
import type { ApiConfigStatus, AppMode, PlateObject } from './types';
import { fetchApiStatus } from './lib/apiClient';
import {
  clearUserApiKeys,
  loadStoredObjects,
  loadUserApiKeys,
  loadViewerPrefs,
  saveStoredObjects,
  saveUserApiKeys,
  saveViewerPrefs,
  type UserApiKeys,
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

  const [userKeys, setUserKeys] = useState<UserApiKeys>(() => loadUserApiKeys());
  const [geminiDraft, setGeminiDraft] = useState<string>(userKeys.geminiApiKey);
  const [hfDraft, setHfDraft] = useState<string>(userKeys.hfToken);
  const [showSecrets, setShowSecrets] = useState<boolean>(false);
  const keysDialogRef = useRef<HTMLDialogElement | null>(null);
  const geminiInputId = useId();
  const hfInputId = useId();

  const hasBrowserGemini = Boolean(userKeys.geminiApiKey.trim());
  const hasBrowserHf = Boolean(userKeys.hfToken.trim().startsWith('hf_'));

  const effectiveApiStatus: ApiConfigStatus | null = apiStatus
    ? {
        ...apiStatus,
        hasGeminiKey: hasBrowserGemini || apiStatus.hasGeminiKey,
        hasHfToken: hasBrowserHf || apiStatus.hasHfToken,
      }
    : hasBrowserGemini || hasBrowserHf
    ? {
        hasGeminiKey: hasBrowserGemini,
        hasHfToken: hasBrowserHf,
        geminiModel: 'gemini-2.5-flash',
      }
    : null;

  const openKeysDialog = () => {
    setGeminiDraft(userKeys.geminiApiKey);
    setHfDraft(userKeys.hfToken);
    setShowSecrets(false);
    keysDialogRef.current?.showModal();
  };

  const handleSaveKeys = (e: React.FormEvent) => {
    e.preventDefault();
    const next: UserApiKeys = {
      geminiApiKey: geminiDraft.trim(),
      hfToken: hfDraft.trim(),
    };
    saveUserApiKeys(next);
    setUserKeys(next);
    keysDialogRef.current?.close();
  };

  const handleClearKeys = () => {
    clearUserApiKeys();
    setUserKeys({ geminiApiKey: '', hfToken: '' });
    setGeminiDraft('');
    setHfDraft('');
    keysDialogRef.current?.close();
  };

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

        {/* API Status Indicators & Browser Key Config */}
        <div className="api-status-pills" aria-label="Stato configurazione API">
          {backendOffline ? (
            <span className="env-pill pill-err">
              <AlertCircle size={13} aria-hidden="true" /> Backend offline (:3001)
            </span>
          ) : (
            <>
              <span className={`env-pill ${effectiveApiStatus?.hasGeminiKey ? 'pill-ok' : 'pill-warn'}`}>
                {effectiveApiStatus?.hasGeminiKey ? (
                  <CheckCircle2 size={13} aria-hidden="true" />
                ) : (
                  <AlertCircle size={13} aria-hidden="true" />
                )}
                <span>
                  Gemini API:{' '}
                  {hasBrowserGemini
                    ? 'Attiva (Browser)'
                    : apiStatus?.hasGeminiKey
                    ? 'Attiva (Server)'
                    : 'Non configurata'}
                </span>
              </span>
              <span className={`env-pill ${effectiveApiStatus?.hasHfToken ? 'pill-ok' : 'pill-neutral'}`}>
                <Layers size={13} aria-hidden="true" />
                <span>
                  HF Token:{' '}
                  {hasBrowserHf
                    ? 'Attivo (Browser)'
                    : apiStatus?.hasHfToken
                    ? 'Attivo (Server)'
                    : 'Free Anonimo'}
                </span>
              </span>
            </>
          )}
          <button type="button" className="btn-api-keys" onClick={openKeysDialog}>
            <KeyRound size={13} aria-hidden="true" />
            <span>Chiavi API</span>
          </button>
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
              apiStatus={effectiveApiStatus}
              onModelGenerated={handleModelGenerated}
            />
          </div>

          <div hidden={mode !== 'cad'}>
            <CadModePanel
              apiStatus={effectiveApiStatus}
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

      <dialog
        ref={keysDialogRef}
        className="api-keys-dialog"
        aria-labelledby="api-keys-dialog-title"
        onClick={(e) => {
          if (e.target === keysDialogRef.current) {
            keysDialogRef.current.close();
          }
        }}
      >
        <form className="api-keys-form" onSubmit={handleSaveKeys}>
          <div className="api-keys-dialog-header">
            <h2 id="api-keys-dialog-title">Chiavi API personali (solo browser)</h2>
            <button
              type="button"
              className="btn-dialog-close"
              onClick={() => keysDialogRef.current?.close()}
              aria-label="Chiudi finestra chiavi API"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <p className="api-keys-note">
            Le chiavi inserite qui vengono salvate esclusivamente nel <code>localStorage</code> del tuo browser
            (sul tuo dispositivo) e inviate solo al momento della richiesta. Non vengono mai salvate sul server.
          </p>

          <div className="api-keys-field">
            <label htmlFor={geminiInputId}>Gemini API Key (opzionale per CAD / Pre-check)</label>
            <input
              id={geminiInputId}
              type={showSecrets ? 'text' : 'password'}
              value={geminiDraft}
              onChange={(e) => setGeminiDraft(e.target.value)}
              placeholder="AIza..."
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          <div className="api-keys-field">
            <label htmlFor={hfInputId}>Hugging Face Token (opzionale, per più quota ZeroGPU)</label>
            <input
              id={hfInputId}
              type={showSecrets ? 'text' : 'password'}
              value={hfDraft}
              onChange={(e) => setHfDraft(e.target.value)}
              placeholder="hf_..."
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          <div className="api-keys-toggle-row">
            <button
              type="button"
              className="btn-secondary btn-compact"
              onClick={() => setShowSecrets((v) => !v)}
            >
              {showSecrets ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
              <span>{showSecrets ? 'Nascondi chiavi' : 'Mostra chiavi'}</span>
            </button>
          </div>

          <div className="api-keys-dialog-actions">
            {(hasBrowserGemini || hasBrowserHf) && (
              <button
                type="button"
                className="btn-secondary btn-danger-outline"
                onClick={handleClearKeys}
              >
                Cancella chiavi
              </button>
            )}
            <div className="api-keys-actions-right">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => keysDialogRef.current?.close()}
              >
                Annulla
              </button>
              <button type="submit" className="btn-primary">
                Salva nel browser
              </button>
            </div>
          </div>
        </form>
      </dialog>
    </div>
  );
};
