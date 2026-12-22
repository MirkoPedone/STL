import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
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
  hapticTap,
} from '../theme/tokens';
import type {
  AppSettings,
  CadChatTurn,
  CadMeasurement,
  MissingAngle,
  MobilePhoto,
  SavedModelItem,
  ServerStatus,
} from '../types/models';
import { generateMissingViewsMobile, generateOrRefineCadMobile } from '../services/api';
import { downloadRemoteModelToDisk } from '../services/storage';
import { GlassCard } from '../components/GlassCard';
import { PressButton } from '../components/PressButton';
import { PhotoCarouselStrip } from '../components/PhotoCarouselStrip';
import { GuidedCameraModal } from '../components/GuidedCameraModal';

const QUICK_REFINEMENTS = [
  'Allarga i fori di +1 mm',
  'Pareti più spesse (+1.5 mm)',
  'Aggiungi raccordi sui bordi',
  'Aggiungi nervatura rinforzo',
];

interface CadScreenProps {
  settings: AppSettings;
  serverStatus: ServerStatus | null;
  onModelCreated: (item: SavedModelItem) => void;
}

export const CadScreen: React.FC<CadScreenProps> = ({
  settings,
  serverStatus,
  onModelCreated,
}) => {
  const [photos, setPhotos] = useState<MobilePhoto[]>([]);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [measurements, setMeasurements] = useState<CadMeasurement[]>([]);
  const [qualityMode, setQualityMode] = useState<'precision' | 'fast'>('precision');

  const [generatingViews, setGeneratingViews] = useState(false);
  const [viewsNotice, setViewsNotice] = useState<string | null>(null);
  const [viewsError, setViewsError] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentCode, setCurrentCode] = useState('');
  const [chatHistory, setChatHistory] = useState<CadChatTurn[]>([]);
  const [refineText, setRefineText] = useState('');

  const hasGemini = Boolean(settings.geminiApiKey.trim() || serverStatus?.hasGeminiKey);

  const handleAddPhotos = (added: MobilePhoto[]) => {
    setPhotos((prev) => [...prev, ...added].slice(0, 3));
    setError(null);
    setViewsError(null);
  };

  const handleGenerateViews = async () => {
    if (photos.length === 0 || photos.length >= 3 || generatingViews) return;
    const angles: MissingAngle[] = ['back', 'left'];
    const target = angles.slice(Math.max(0, photos.length - 1));
    setGeneratingViews(true);
    setViewsError(null);
    setViewsNotice(null);
    try {
      const { generatedPhotos, modelUsed } = await generateMissingViewsMobile(
        settings,
        photos,
        target
      );
      setPhotos((prev) => [...prev, ...generatedPhotos].slice(0, 3));
      setViewsNotice(`Aggiunte ${generatedPhotos.length} viste tecniche con ${modelUsed}!`);
      hapticSuccess();
    } catch (err) {
      hapticError();
      setViewsError(err instanceof Error ? err.message : 'Errore generazione viste Gemini.');
    } finally {
      setGeneratingViews(false);
    }
  };

  const handleUpdateMeasurement = (id: string, field: 'label' | 'valueMm', val: string) => {
    setMeasurements((prev) => prev.map((m) => (m.id === id ? { ...m, [field]: val } : m)));
  };

  const handleAddMeasurement = () => {
    if (measurements.length >= 8) return;
    hapticTap();
    setMeasurements((prev) => [
      ...prev,
      { id: `m_${Date.now()}`, label: '', valueMm: '' },
    ]);
  };

  const runCadRequest = async (refinementPrompt?: string) => {
    if ((!currentCode && photos.length === 0 && !description.trim()) || loading) return;
    setLoading(true);
    setError(null);

    const nextHistory = refinementPrompt
      ? [
          ...chatHistory,
          {
            id: `u_${Date.now()}`,
            role: 'user' as const,
            message: refinementPrompt,
            timestamp: Date.now(),
          },
        ]
      : [];

    if (refinementPrompt) {
      setChatHistory(nextHistory);
      setRefineText('');
    }

    try {
      const validMeasures = measurements.filter(
        (m) => m.label.trim() && Number(m.valueMm.replace(',', '.')) > 0
      );
      const res = await generateOrRefineCadMobile(settings, {
        photos,
        description,
        measurements: validMeasures,
        history: nextHistory.map((t) => ({ role: t.role, message: t.message })),
        currentCode: refinementPrompt ? currentCode : undefined,
        refinementPrompt,
        qualityMode,
      });

      setCurrentCode(res.code);
      setChatHistory([
        ...nextHistory,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          message: res.explanation,
          summaryDimensions: res.summaryDimensions,
          timestamp: Date.now(),
        },
      ]);

      if (res.stlParts && res.stlParts.length > 1) {
        for (const part of res.stlParts) {
          const savedPart = await downloadRemoteModelToDisk({
            fullUrl: `${settings.serverUrl}${part.stlDownloadUrl}`,
            fileName: part.stlFileName || part.name,
            format: 'stl',
            sourceLabel: `CAD · ${part.name} (${res.summaryDimensions})`,
            dimensionsMm: {
              x: part.stlStats.widthMm,
              y: part.stlStats.depthMm,
              z: part.stlStats.heightMm,
            },
            triangles: part.stlStats.triangles,
            volumeCm3: part.stlStats.volumeCm3,
          });
          onModelCreated(savedPart);
        }
        hapticSuccess();
        return;
      }

      if (!res.stlDownloadUrl) {
        throw new Error('Il server non ha restituito lo STL compilato. Riavvia il backend aggiornato.');
      }

      const saved = await downloadRemoteModelToDisk({
        fullUrl: `${settings.serverUrl}${res.stlDownloadUrl}`,
        fileName: res.stlFileName || 'pezzo_cad',
        format: 'stl',
        sourceLabel: `CAD · ${res.summaryDimensions}`,
        dimensionsMm: res.stlStats
          ? {
              x: res.stlStats.widthMm,
              y: res.stlStats.depthMm,
              z: res.stlStats.heightMm,
            }
          : undefined,
        triangles: res.stlStats?.triangles,
        volumeCm3: res.stlStats?.volumeCm3,
      });

      hapticSuccess();
      onModelCreated(saved);
    } catch (err) {
      hapticError();
      const msg = err instanceof Error ? err.message : 'Errore generazione CAD.';
      setError(msg);
      if (refinementPrompt) {
        setChatHistory((prev) => [
          ...prev,
          {
            id: `e_${Date.now()}`,
            role: 'assistant',
            message: msg,
            timestamp: Date.now(),
            isError: true,
          },
        ]);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.heroHeader}>
          <Text style={styles.heroKicker}>PARAMETRIC CAD 1:1</Text>
          <Text style={styles.heroTitle}>Pezzo Tecnico / CAD</Text>
          <Text style={styles.heroSub}>
            Staffe, ganci, boccole e ricambi in millimetri esatti da foto + quote col calibro, compilati in STL binario sul server.
          </Text>
        </View>

        {/* 1. Photos (optional) */}
        <GlassCard>
          <PhotoCarouselStrip
            photos={photos}
            maxPhotos={3}
            title="1. Disegno tecnico o foto (opzionale, 0–3)"
            subtitle="Opzionale se le misure sono già nel testo. Carica solo viste coerenti col progetto."
            onAddPhotos={handleAddPhotos}
            onRemovePhoto={(id) => setPhotos((p) => p.filter((x) => x.id !== id))}
            onOpenCamera={() => setCameraOpen(true)}
            onGenerateMissingViews={handleGenerateViews}
            generatingViews={generatingViews}
            generateViewsDisabled={!hasGemini || loading}
            generateViewsNotice={viewsNotice}
            generateViewsError={viewsError}
          />
        </GlassCard>

        {/* 2. Description */}
        <GlassCard>
          <Text style={styles.cardTitle}>2. Specifica tecnica e dimensioni</Text>
          <TextInput
            style={styles.textArea}
            multiline
            numberOfLines={4}
            value={description}
            onChangeText={setDescription}
            placeholder="Es. Base 300x288x22 mm con 12 scanalature R=12 mm e coperchio separato..."
            placeholderTextColor={Colors.textMuted}
          />
        </GlassCard>

        {/* 3. Measurements in mm (optional) */}
        <GlassCard>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>3. Quote aggiuntive (opzionali, mm)</Text>
            {measurements.length < 8 && (
              <PressButton
                label="Quota"
                icon="add"
                variant="ghost"
                compact
                onPress={handleAddMeasurement}
              />
            )}
          </View>

          <View style={styles.measuresList}>
            {measurements.map((m) => (
              <View key={m.id} style={styles.measureRow}>
                <TextInput
                  style={[styles.input, { flex: 1.5 }]}
                  value={m.label}
                  onChangeText={(t) => handleUpdateMeasurement(m.id, 'label', t)}
                  placeholder="Nome quota"
                  placeholderTextColor={Colors.textMuted}
                />
                <View style={styles.mmBox}>
                  <TextInput
                    style={styles.mmInput}
                    keyboardType="decimal-pad"
                    value={m.valueMm}
                    onChangeText={(t) => handleUpdateMeasurement(m.id, 'valueMm', t)}
                    placeholder="mm"
                    placeholderTextColor={Colors.textMuted}
                  />
                  <Text style={styles.mmUnit}>mm</Text>
                </View>
                <Pressable
                  onPress={() => {
                    hapticTap();
                    setMeasurements((prev) => prev.filter((x) => x.id !== m.id));
                  }}
                  style={styles.delIconBtn}
                >
                  <Ionicons name="trash-outline" size={16} color={Colors.textSecondary} />
                </Pressable>
              </View>
            ))}
          </View>
        </GlassCard>

        {/* 4. Quality Mode */}
        <GlassCard>
          <Text style={styles.cardTitle}>4. Motore CAD</Text>
          <View style={styles.rowBetween}>
            <PressButton
              label="Alta precisione (Pro)"
              variant={qualityMode === 'precision' ? 'primary' : 'ghost'}
              compact
              onPress={() => {
                hapticSelection();
                setQualityMode('precision');
              }}
            />
            <PressButton
              label="Veloce (Flash)"
              variant={qualityMode === 'fast' ? 'primary' : 'ghost'}
              compact
              onPress={() => {
                hapticSelection();
                setQualityMode('fast');
              }}
            />
          </View>
        </GlassCard>

        {error && (
          <View style={styles.errorCard}>
            <Ionicons name="alert-circle" size={18} color={Colors.danger} />
            <Text style={styles.errorCardText}>{error}</Text>
          </View>
        )}

        <PressButton
          label={loading ? 'Generazione solido CAD...' : 'Genera STL Parametrico 1:1'}
          icon="construct"
          variant="primary"
          loading={loading}
          disabled={(photos.length === 0 && !description.trim()) || !hasGemini}
          onPress={() => runCadRequest()}
        />

        {/* 4. Iterative Refinement Chat */}
        {currentCode !== '' && (
          <GlassCard tone="elevated">
            <Text style={styles.cardTitle}>Rifinitura Iterativa con Gemini</Text>
            <View style={styles.chatList}>
              {chatHistory.map((turn) => (
                <View
                  key={turn.id}
                  style={[
                    styles.chatBubble,
                    turn.role === 'user' ? styles.chatUser : styles.chatBot,
                    turn.isError && styles.chatErr,
                  ]}
                >
                  <Text style={styles.chatRole}>
                    {turn.role === 'user' ? 'Tu' : 'Ingegnere CAD'}
                    {turn.summaryDimensions ? ` · ${turn.summaryDimensions}` : ''}
                  </Text>
                  <Text style={styles.chatMsg}>{turn.message}</Text>
                </View>
              ))}
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipsRow}
            >
              {QUICK_REFINEMENTS.map((chip) => (
                <Pressable
                  key={chip}
                  disabled={loading}
                  onPress={() => {
                    hapticSelection();
                    runCadRequest(chip);
                  }}
                  style={styles.quickChip}
                >
                  <Text style={styles.quickChipText}>{chip}</Text>
                </Pressable>
              ))}
            </ScrollView>

            <View style={styles.refineRow}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                value={refineText}
                onChangeText={setRefineText}
                placeholder='Es. "Allarga il foro centrale a 8 mm"'
                placeholderTextColor={Colors.textMuted}
              />
              <PressButton
                label="Invia"
                icon="send"
                compact
                loading={loading}
                disabled={!refineText.trim()}
                onPress={() => runCadRequest(refineText.trim())}
              />
            </View>
          </GlassCard>
        )}

        <GuidedCameraModal
          visible={cameraOpen}
          existingCount={photos.length}
          maxPhotos={3}
          onCapture={(pic) => handleAddPhotos([pic])}
          onClose={() => setCameraOpen(false)}
        />
      </ScrollView>
    </KeyboardAvoidingView>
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
    marginBottom: 8,
  },
  input: {
    backgroundColor: Colors.surfaceInput,
    borderWidth: 1,
    borderColor: Colors.borderSpecular,
    borderRadius: Radii.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: Colors.textPrimary,
    fontSize: 14,
  },
  textArea: {
    backgroundColor: Colors.surfaceInput,
    borderWidth: 1,
    borderColor: Colors.borderSpecular,
    borderRadius: Radii.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: Colors.textPrimary,
    fontSize: 14,
    minHeight: 74,
    textAlignVertical: 'top',
  },
  measuresList: {
    gap: 8,
    marginTop: 6,
  },
  measureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  mmBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surfaceInput,
    borderWidth: 1,
    borderColor: Colors.borderSpecular,
    borderRadius: Radii.sm,
    paddingHorizontal: 10,
    width: 92,
  },
  mmInput: {
    flex: 1,
    paddingVertical: 10,
    color: Colors.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  mmUnit: {
    fontSize: 12,
    color: Colors.textMuted,
    fontWeight: '600',
  },
  delIconBtn: {
    width: 34,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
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
  },
  chatList: {
    gap: 8,
    marginBottom: 10,
  },
  chatBubble: {
    padding: 10,
    borderRadius: Radii.sm,
    borderWidth: 1,
  },
  chatUser: {
    backgroundColor: Colors.surfaceTonal,
    borderColor: Colors.borderAccent,
  },
  chatBot: {
    backgroundColor: Colors.surfaceInput,
    borderColor: Colors.borderSubtle,
  },
  chatErr: {
    backgroundColor: Colors.dangerBg,
    borderColor: Colors.dangerBorder,
  },
  chatRole: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primary,
    marginBottom: 3,
  },
  chatMsg: {
    fontSize: 13,
    color: Colors.textPrimary,
    lineHeight: 18,
  },
  chipsRow: {
    gap: 8,
    paddingVertical: 6,
  },
  quickChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radii.pill,
    backgroundColor: Colors.surfaceInput,
    borderWidth: 1,
    borderColor: Colors.borderSpecular,
  },
  quickChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  refineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
});
