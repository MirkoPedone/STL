import React, { useEffect, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  Colors,
  Radii,
  Spacing,
  hapticError,
  hapticSelection,
  hapticSuccess,
} from '../theme/tokens';
import type {
  AppSettings,
  MissingAngle,
  MobilePhoto,
  PrecheckResult,
  SavedModelItem,
  ServerStatus,
} from '../types/models';
import {
  generateMissingViewsMobile,
  pollOrganicJobMobile,
  runPhotoPrecheckMobile,
  startOrganicJobMobile,
} from '../services/api';
import { downloadRemoteModelToDisk } from '../services/storage';
import { GlassCard } from '../components/GlassCard';
import { PressButton } from '../components/PressButton';
import { PhotoCarouselStrip } from '../components/PhotoCarouselStrip';
import { GuidedCameraModal } from '../components/GuidedCameraModal';

const SPACE_OPTIONS = [
  {
    id: 'tencent/Hunyuan3D-2',
    label: 'Hunyuan3D-2',
    badge: '1 Foto · Veloce',
    multiView: false,
    desc: 'Geometria solida e pulita da una singola foto.',
  },
  {
    id: 'tencent/Hunyuan3D-2mv',
    label: 'Hunyuan3D-2mv',
    badge: '1–4 Viste · Pro',
    multiView: true,
    desc: 'Sfrutta fino a 4 angolazioni (anche generate da Gemini).',
  },
  {
    id: 'trellis-community/TRELLIS',
    label: 'TRELLIS',
    badge: 'Multi-Vista',
    multiView: true,
    desc: 'Ottimo per miniature e superfici organiche complesse.',
  },
  {
    id: 'microsoft/TRELLIS.2',
    label: 'TRELLIS.2 HD',
    badge: '1 Foto · HD',
    multiView: false,
    desc: 'Alta risoluzione per singola immagine.',
  },
];

interface OrganicScreenProps {
  settings: AppSettings;
  serverStatus: ServerStatus | null;
  onModelCreated: (item: SavedModelItem) => void;
}

export const OrganicScreen: React.FC<OrganicScreenProps> = ({
  settings,
  serverStatus,
  onModelCreated,
}) => {
  const [photos, setPhotos] = useState<MobilePhoto[]>([]);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [spaceId, setSpaceId] = useState('tencent/Hunyuan3D-2');
  const [removeBackground, setRemoveBackground] = useState(true);
  const [steps, setSteps] = useState(15);

  const [generatingViews, setGeneratingViews] = useState(false);
  const [viewsNotice, setViewsNotice] = useState<string | null>(null);
  const [viewsError, setViewsError] = useState<string | null>(null);

  const [precheckLoading, setPrecheckLoading] = useState(false);
  const [precheck, setPrecheck] = useState<PrecheckResult | null>(null);
  const [precheckError, setPrecheckError] = useState<string | null>(null);

  const [jobRunning, setJobRunning] = useState(false);
  const [jobStage, setJobStage] = useState('');
  const [jobPercent, setJobPercent] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [jobError, setJobError] = useState<string | null>(null);

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const clockRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const activeSpace = SPACE_OPTIONS.find((s) => s.id === spaceId) ?? SPACE_OPTIONS[0];
  const hasGemini = Boolean(settings.geminiApiKey.trim() || serverStatus?.hasGeminiKey);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      if (clockRef.current) clearInterval(clockRef.current);
    };
  }, []);

  const stopPolling = () => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (clockRef.current) {
      clearInterval(clockRef.current);
      clockRef.current = null;
    }
  };

  const handleAddPhotos = (added: MobilePhoto[]) => {
    setPhotos((prev) => [...prev, ...added].slice(0, 4));
    setPrecheck(null);
    setViewsError(null);
    setViewsNotice(null);
    setJobError(null);
  };

  const handleRemovePhoto = (id: string) => {
    setPhotos((prev) => prev.filter((p) => p.id !== id));
    setPrecheck(null);
  };

  const handleGenerateViews = async () => {
    if (photos.length === 0 || photos.length >= 4 || generatingViews) return;
    const allAdditional: MissingAngle[] = ['back', 'left', 'right'];
    const targetAngles = allAdditional.slice(Math.max(0, photos.length - 1));
    if (targetAngles.length === 0) return;

    setGeneratingViews(true);
    setViewsError(null);
    setViewsNotice(null);
    try {
      const { generatedPhotos, modelUsed } = await generateMissingViewsMobile(
        settings,
        photos,
        targetAngles
      );
      setPhotos((prev) => [...prev, ...generatedPhotos].slice(0, 4));
      setViewsNotice(`Aggiunte ${generatedPhotos.length} viste con ${modelUsed}!`);
      if (!activeSpace.multiView) {
        setSpaceId('tencent/Hunyuan3D-2mv');
      }
      hapticSuccess();
    } catch (err) {
      hapticError();
      setViewsError(err instanceof Error ? err.message : 'Errore generazione viste Gemini.');
    } finally {
      setGeneratingViews(false);
    }
  };

  const handlePrecheck = async () => {
    if (photos.length === 0 || precheckLoading) return;
    setPrecheckLoading(true);
    setPrecheckError(null);
    try {
      const res = await runPhotoPrecheckMobile(settings, photos);
      setPrecheck(res);
      hapticSuccess();
    } catch (err) {
      hapticError();
      setPrecheckError(err instanceof Error ? err.message : 'Errore pre-check Gemini.');
    } finally {
      setPrecheckLoading(false);
    }
  };

  const handleGenerate3D = async () => {
    if (photos.length === 0 || jobRunning) return;
    setJobRunning(true);
    setJobError(null);
    setJobPercent(8);
    setElapsedSec(0);
    setJobStage(`Invio foto a ${activeSpace.label}...`);

    const startedAt = Date.now();
    clockRef.current = setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);

    try {
      const { jobId } = await startOrganicJobMobile(settings, {
        photos,
        spaceId,
        removeBackground,
        steps,
      });

      pollTimerRef.current = setInterval(async () => {
        try {
          const status = await pollOrganicJobMobile(settings, jobId);
          setJobStage(status.message || 'Ricostruzione 3D in corso...');
          if (typeof status.progressPercent === 'number') {
            setJobPercent(status.progressPercent);
          }

          if (status.status === 'completed' && status.downloadUrl) {
            stopPolling();
            setJobStage('Download modello sul dispositivo...');
            setJobPercent(96);
            const fullUrl = `${settings.serverUrl}${status.downloadUrl}`;
            const baseName = photos[0]?.name.replace(/\.[^.]+$/, '') || 'modello_organico';
            const fmt = status.format === 'stl' ? 'stl' : 'glb';
            const saved = await downloadRemoteModelToDisk({
              fullUrl,
              fileName: `${baseName}_3d`,
              format: fmt,
              sourceLabel: status.spaceUsed || spaceId,
            });
            setJobPercent(100);
            setJobRunning(false);
            hapticSuccess();
            onModelCreated(saved);
          } else if (status.status === 'error') {
            stopPolling();
            setJobRunning(false);
            setJobError(status.error || status.message || 'Errore generazione 3D.');
            hapticError();
          }
        } catch (pollErr) {
          // Transient network blip (e.g. waking phone) -> keep polling calmly
          setJobStage('Riconnessione al server in corso...');
        }
      }, 2000);
    } catch (err) {
      stopPolling();
      setJobRunning(false);
      hapticError();
      setJobError(err instanceof Error ? err.message : 'Errore connessione al backend.');
    }
  };

  return (
    <ScrollView
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.heroHeader}>
        <Text style={styles.heroKicker}>IMAGE-TO-3D STUDIO</Text>
        <Text style={styles.heroTitle}>Foto → Modello 3D</Text>
        <Text style={styles.heroSub}>
          Scatta 1 foto o più angolazioni, lascia che Gemini completi le viste mancanti e genera la mesh 3D pronta per stampa.
        </Text>
      </View>

      {/* 1. Photos + Guided Camera + Gemini Missing Angles */}
      <GlassCard>
        <PhotoCarouselStrip
          photos={photos}
          maxPhotos={4}
          title="1. Foto dell’oggetto"
          subtitle="Sfondo uniforme e buona luce. Con 1 sola foto puoi generare Retro, Sinistra e Destra con Gemini."
          onAddPhotos={handleAddPhotos}
          onRemovePhoto={handleRemovePhoto}
          onOpenCamera={() => setCameraOpen(true)}
          onGenerateMissingViews={handleGenerateViews}
          generatingViews={generatingViews}
          generateViewsDisabled={!hasGemini || jobRunning}
          generateViewsNotice={viewsNotice}
          generateViewsError={viewsError}
        />
      </GlassCard>

      {/* 2. Optional Gemini Quality Pre-Check */}
      <GlassCard>
        <View style={styles.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>2. Pre-check Gemini</Text>
            <Text style={styles.cardSub}>Verifica luce, sfondo e nitidezza prima del 3D.</Text>
          </View>
          <PressButton
            label="Analizza"
            icon="scan-outline"
            variant="secondary"
            compact
            loading={precheckLoading}
            disabled={photos.length === 0 || !hasGemini || jobRunning}
            onPress={handlePrecheck}
          />
        </View>

        {precheckError && <Text style={styles.errorInline}>{precheckError}</Text>}

        {precheck && (
          <View style={styles.precheckBox}>
            <View style={styles.rowBetween}>
              <Text
                style={[
                  styles.scoreLabel,
                  {
                    color:
                      precheck.overallScore === 'ottimo'
                        ? Colors.success
                        : precheck.overallScore === 'accettabile'
                        ? Colors.warning
                        : Colors.danger,
                  },
                ]}
              >
                {precheck.overallScore.toUpperCase()}
              </Text>
              <Text style={styles.metaSmall}>
                {precheck.readyFor3D ? 'Pronta per 3D' : 'Rischio artefatti'}
              </Text>
            </View>
            <Text style={styles.bodyText}>{precheck.subjectDescription}</Text>
            {precheck.tips.map((t, i) => (
              <Text key={i} style={styles.tipItem}>
                • {t}
              </Text>
            ))}
          </View>
        )}
      </GlassCard>

      {/* 3. Hugging Face Engine Picker */}
      <GlassCard>
        <Text style={styles.cardTitle}>3. Motore Ricostruzione 3D</Text>
        <View style={styles.spaceGrid}>
          {SPACE_OPTIONS.map((opt) => {
            const active = opt.id === spaceId;
            return (
              <Pressable
                key={opt.id}
                onPress={() => {
                  hapticSelection();
                  setSpaceId(opt.id);
                }}
                style={[styles.spacePill, active && styles.spacePillActive]}
              >
                <View style={styles.rowBetween}>
                  <Text style={[styles.spaceName, active && styles.spaceNameActive]}>
                    {opt.label}
                  </Text>
                  <Text style={styles.spaceBadge}>{opt.badge}</Text>
                </View>
                <Text style={styles.spaceDesc}>{opt.desc}</Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.switchTitle}>Rimozione sfondo automatica</Text>
            <Text style={styles.metaSmall}>Consigliata per mesh pulite</Text>
          </View>
          <Switch
            value={removeBackground}
            onValueChange={setRemoveBackground}
            trackColor={{ false: '#263042', true: Colors.primaryDeep }}
            thumbColor={removeBackground ? Colors.primary : '#94A3B8'}
          />
        </View>

        <View style={styles.stepsRow}>
          <Text style={styles.switchTitle}>Dettaglio diffusione: {steps} step</Text>
          <View style={styles.stepsChips}>
            {[10, 15, 22, 30].map((v) => (
              <Pressable
                key={v}
                onPress={() => {
                  hapticSelection();
                  setSteps(v);
                }}
                style={[styles.miniChip, steps === v && styles.miniChipActive]}
              >
                <Text style={[styles.miniChipText, steps === v && { color: Colors.primary }]}>
                  {v}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      </GlassCard>

      {/* Async Job Live Progress Card */}
      {jobRunning && (
        <GlassCard tone="accent">
          <View style={styles.rowBetween}>
            <Text style={styles.progressTitle}>{jobStage}</Text>
            <Text style={styles.monoClock}>
              {String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:
              {String(elapsedSec % 60).padStart(2, '0')}
            </Text>
          </View>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${Math.max(8, Math.min(100, jobPercent))}%` }]} />
          </View>
          <Text style={styles.metaSmall}>
            Elaborazione su server: puoi anche cambiare app senza perdere la generazione.
          </Text>
          <PressButton
            label="Annulla attesa"
            variant="danger"
            compact
            onPress={() => {
              stopPolling();
              setJobRunning(false);
            }}
            style={{ marginTop: 8 }}
          />
        </GlassCard>
      )}

      {jobError && (
        <View style={styles.errorCard}>
          <Ionicons name="alert-circle" size={18} color={Colors.danger} />
          <Text style={styles.errorCardText}>{jobError}</Text>
        </View>
      )}

      <PressButton
        label={jobRunning ? 'Generazione 3D in corso...' : 'Genera Modello 3D da Foto'}
        icon="cube"
        variant="primary"
        loading={jobRunning}
        disabled={photos.length === 0 || generatingViews}
        onPress={handleGenerate3D}
      />

      <GuidedCameraModal
        visible={cameraOpen}
        existingCount={photos.length}
        maxPhotos={4}
        onCapture={(pic) => handleAddPhotos([pic])}
        onClose={() => setCameraOpen(false)}
      />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scrollContent: {
    padding: Spacing.lg,
    paddingBottom: 120,
    gap: Spacing.md,
  },
  heroHeader: {
    gap: 4,
    paddingHorizontal: 2,
  },
  heroKicker: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.2,
    color: Colors.primary,
  },
  heroTitle: {
    fontSize: 27,
    fontWeight: '800',
    color: Colors.textPrimary,
    letterSpacing: -0.6,
  },
  heroSub: {
    fontSize: 13.5,
    color: Colors.textSecondary,
    lineHeight: 19,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.textPrimary,
    letterSpacing: -0.2,
  },
  cardSub: {
    fontSize: 12.5,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  precheckBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: Radii.md,
    backgroundColor: Colors.surfaceInput,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    gap: 6,
  },
  scoreLabel: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  bodyText: {
    fontSize: 13.5,
    color: Colors.textPrimary,
    lineHeight: 18,
  },
  tipItem: {
    fontSize: 12.5,
    color: Colors.textSecondary,
    lineHeight: 17,
  },
  metaSmall: {
    fontSize: 12,
    color: Colors.textMuted,
  },
  spaceGrid: {
    gap: 8,
    marginTop: 10,
  },
  spacePill: {
    padding: 12,
    borderRadius: Radii.md,
    backgroundColor: Colors.surfaceInput,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    gap: 3,
  },
  spacePillActive: {
    backgroundColor: Colors.surfaceTonal,
    borderColor: Colors.primary,
  },
  spaceName: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  spaceNameActive: {
    color: Colors.primary,
  },
  spaceBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  spaceDesc: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: Colors.borderSubtle,
  },
  switchTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  stepsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  stepsChips: {
    flexDirection: 'row',
    gap: 6,
  },
  miniChip: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: Radii.pill,
    backgroundColor: Colors.surfaceInput,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  miniChipActive: {
    backgroundColor: Colors.surfaceTonal,
    borderColor: Colors.primary,
  },
  miniChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  progressTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: Colors.textPrimary,
    flex: 1,
  },
  monoClock: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primary,
  },
  progressTrack: {
    height: 8,
    borderRadius: Radii.pill,
    backgroundColor: 'rgba(15, 23, 42, 0.9)',
    overflow: 'hidden',
    marginVertical: 10,
  },
  progressFill: {
    height: '100%',
    borderRadius: Radii.pill,
    backgroundColor: Colors.primary,
  },
  errorInline: {
    color: '#FECDD3',
    fontSize: 12.5,
    marginTop: 8,
  },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: Radii.md,
    backgroundColor: Colors.dangerBg,
    borderWidth: 1,
    borderColor: Colors.dangerBorder,
  },
  errorCardText: {
    flex: 1,
    fontSize: 13,
    color: '#FECDD3',
    lineHeight: 18,
  },
});
