import React, { useId, useRef, useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import type { UploadedPhoto } from '../types';

interface PhotoDropzoneProps {
  photos: UploadedPhoto[];
  maxPhotos: number;
  label: string;
  hint: string;
  showViewRoles?: boolean;
  onAddFiles: (files: File[]) => void;
  onRemovePhoto: (id: string) => void;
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
    </div>
  );
};
