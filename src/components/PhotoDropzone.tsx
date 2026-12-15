import React, { useId, useRef, useState } from 'react';
import { AlertCircle, ImagePlus, Loader2, Sparkles, Trash2 } from 'lucide-react';
import type { UploadedPhoto } from '../types';

interface PhotoDropzoneProps {
  photos: UploadedPhoto[];
  maxPhotos: number;
  label: string;
  hint: string;
  showViewRoles?: boolean;
  onAddFiles: (files: File[]) => void;
  onRemovePhoto: (id: string) => void;
  onGenerateMissingViews?: () => void;
  generatingViews?: boolean;
  generateViewsDisabled?: boolean;
  generateViewsLabel?: string;
  generateViewsError?: string | null;
  generateViewsNotice?: string | null;
}

const VIEW_LABELS = ['Fronte', 'Retro', 'Sinistra', 'Destra'];

export const PhotoDropzone: React.FC<PhotoDropzoneProps> = ({
  photos,
  maxPhotos,
  label,
  hint,
  showViewRoles = false,
  onAddFiles,
  onRemovePhoto,
  onGenerateMissingViews,
  generatingViews = false,
  generateViewsDisabled = false,
  generateViewsLabel,
  generateViewsError = null,
  generateViewsNotice = null,
}) => {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const valid = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (valid.length > 0) {
      onAddFiles(valid);
    }
  };

  return (
    <div className="photo-dropzone-block">
      <div className="field-label-row">
        <label htmlFor={inputId} className="field-label">
          {label}
        </label>
        <span className="field-counter">
          {photos.length}/{maxPhotos} foto
        </span>
      </div>
      <span className="field-hint">{hint}</span>

      {photos.length < maxPhotos && (
        <div
          className={`dropzone-area ${dragging ? 'dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
          onClick={() => inputRef.current?.click()}
        >
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple={maxPhotos > 1}
            className="visually-hidden"
            onChange={(e) => {
              handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <ImagePlus size={22} aria-hidden="true" />
          <div className="dropzone-text">
            <strong>Trascina qui le foto</strong> oppure clicca per sfogliare
            <span>PNG, JPG o WebP · max 15 MB per immagine</span>
          </div>
        </div>
      )}

      {photos.length > 0 && (
        <ul className="photo-grid" aria-label="Anteprima foto caricate">
          {photos.map((p, idx) => (
            <li key={p.id} className="photo-thumb-card">
              <img
                src={p.previewUrl}
                alt={`Foto caricata ${idx + 1}: ${p.name}`}
                width={96}
                height={96}
              />
              {showViewRoles && idx < 4 && (
                <span className="photo-role-tag">{VIEW_LABELS[idx]}</span>
              )}
              <button
                type="button"
                className="btn-remove-photo"
                aria-label={`Rimuovi ${p.name}`}
                onClick={() => onRemovePhoto(p.id)}
              >
                <Trash2 size={13} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {onGenerateMissingViews && photos.length > 0 && photos.length < maxPhotos && (
        <div className="generate-views-bar">
          <button
            type="button"
            className="btn-secondary btn-generate-views"
            disabled={generatingViews || generateViewsDisabled}
            onClick={onGenerateMissingViews}
          >
            {generatingViews ? (
              <>
                <Loader2 size={14} className="spin-icon" aria-hidden="true" />
                <span>Generazione angolazioni con Gemini...</span>
              </>
            ) : (
              <>
                <Sparkles size={14} aria-hidden="true" />
                <span>
                  {generateViewsLabel ||
                    `Genera le ${maxPhotos - photos.length} angolazioni mancanti con Gemini`}
                </span>
              </>
            )}
          </button>
          {generateViewsDisabled && !generatingViews && (
            <span className="field-hint">
              Configura la Gemini API Key (in alto a destra) per generare le altre angolazioni.
            </span>
          )}
        </div>
      )}

      {generateViewsError && (
        <div className="inline-callout callout-error" role="alert">
          <AlertCircle size={15} aria-hidden="true" />
          <span>{generateViewsError}</span>
        </div>
      )}

      {generateViewsNotice && (
        <div className="inline-callout callout-success" role="status">
          <Sparkles size={15} aria-hidden="true" />
          <span>{generateViewsNotice}</span>
        </div>
      )}
    </div>
  );
};
