import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Radii, Spacing, hapticSelection, hapticSuccess, hapticTap } from '../theme/tokens';
import type { SavedModelItem } from '../types/models';
import { readModelAsBase64, shareModelFile } from '../services/storage';
import { GlassCard } from '../components/GlassCard';
import { PressButton } from '../components/PressButton';
import { Viewer3DWebView, type ViewerStatsEvent } from '../components/Viewer3DWebView';

interface ViewerScreenProps {
  activeModel: SavedModelItem | null;
  onGoCreate: () => void;
}

export const ViewerScreen: React.FC<ViewerScreenProps> = ({
  activeModel,
  onGoCreate,
}) => {
  const [modelBase64, setModelBase64] = useState<string | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [bedSizeMm, setBedSizeMm] = useState<number>(180);
  const [wireframe, setWireframe] = useState(false);
  const [overhangMode, setOverhangMode] = useState(false);
  const [stats, setStats] = useState<ViewerStatsEvent | null>(null);
  const [viewerErr, setViewerErr] = useState<string | null>(null);
  const [cmdNonce, setCmdNonce] = useState<{
    cmd: 'rotateX' | 'rotateY' | 'rotateZ' | 'fit' | 'scale';
    value?: number;
    ts: number;
  } | null>(null);

  useEffect(() => {
    let mounted = true;
    if (!activeModel) {
      setModelBase64(null);
      setStats(null);
      return;
    }
    setLoadingFile(true);
    setViewerErr(null);
    readModelAsBase64(activeModel.localUri)
      .then((b64) => {
        if (mounted) setModelBase64(b64);
      })
      .catch((err) => {
        if (mounted) {
          setViewerErr(err instanceof Error ? err.message : 'Impossibile leggere il file 3D.');
        }
      })
      .finally(() => {
        if (mounted) setLoadingFile(false);
      });
    return () => {
      mounted = false;
    };
  }, [activeModel]);

  const sendCmd = (cmd: 'rotateX' | 'rotateY' | 'rotateZ' | 'fit' | 'scale', value?: number) => {
    hapticTap();
    setCmdNonce({ cmd, value, ts: Date.now() });
  };

  const handleShare = async () => {
    if (!activeModel) return;
    try {
      await shareModelFile(activeModel);
      hapticSuccess();
    } catch (err) {
      Alert.alert('Condivisione', err instanceof Error ? err.message : 'Errore condivisione file.');
    }
  };

  if (!activeModel) {
    return (
      <View style={styles.emptyWrap}>
        <GlassCard style={styles.emptyCard}>
          <Ionicons name="cube-outline" size={52} color={Colors.primary} />
          <Text style={styles.emptyTitle}>Nessun modello aperto</Text>
          <Text style={styles.emptySub}>
            Genera un modello da foto o scegli un file dalla Libreria per ispezionarlo in 3D, controllare gli sbalzi ed esportare lo STL/GLB.
          </Text>
          <PressButton
            label="Crea il primo modello 3D"
            icon="sparkles"
            onPress={onGoCreate}
            style={{ width: '100%', marginTop: 8 }}
          />
        </GlassCard>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Full-bleed WebGL Three.js 3D Stage */}
      <View style={styles.viewportWrap}>
        <Viewer3DWebView
          modelBase64={modelBase64}
          format={activeModel.format}
          bedSizeMm={bedSizeMm}
          wireframe={wireframe}
          overhangMode={overhangMode}
          commandNonce={cmdNonce}
          onStats={setStats}
          onError={setViewerErr}
        />

        {loadingFile && (
          <View style={styles.loadingOverlay}>
            <ActivityIndicator size="large" color={Colors.primary} />
            <Text style={styles.loadingText}>Caricamento mesh 3D...</Text>
          </View>
        )}

        {/* Top Floating HUD */}
        <View style={styles.topHud}>
          <GlassCard padded={false} style={styles.topHudBar}>
            <View style={styles.hudTitleWrap}>
              <Text style={styles.hudModelName} numberOfLines={1}>
                {activeModel.name}.{activeModel.format}
              </Text>
              <Text style={styles.hudSource} numberOfLines={1}>
                {activeModel.sourceLabel}
              </Text>
            </View>

            <Pressable
              onPress={() => {
                hapticSelection();
                setBedSizeMm((v) => (v === 180 ? 256 : 180));
              }}
              style={styles.hudChip}
            >
              <Text style={styles.hudChipText}>
                {bedSizeMm === 180 ? 'A1 mini 180' : 'Piatto 256'}
              </Text>
            </Pressable>
          </GlassCard>

          <View style={styles.toolPillsRow}>
            <Pressable
              onPress={() => {
                hapticSelection();
                setOverhangMode((v) => !v);
              }}
              style={[styles.toolPill, overhangMode && styles.toolPillWarn]}
            >
              <Ionicons
                name="flame-outline"
                size={14}
                color={overhangMode ? Colors.warning : Colors.textPrimary}
              />
              <Text style={[styles.toolPillText, overhangMode && { color: Colors.warning }]}>
                Sbalzi {stats ? `${stats.overhangPercent}%` : ''}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                hapticSelection();
                setWireframe((v) => !v);
              }}
              style={[styles.toolPill, wireframe && styles.toolPillActive]}
            >
              <Ionicons
                name="grid-outline"
                size={14}
                color={wireframe ? Colors.primary : Colors.textPrimary}
              />
              <Text style={[styles.toolPillText, wireframe && { color: Colors.primary }]}>
                Wireframe
              </Text>
            </Pressable>

            <Pressable onPress={() => sendCmd('fit')} style={styles.toolPill}>
              <Ionicons name="scan-outline" size={14} color={Colors.textPrimary} />
              <Text style={styles.toolPillText}>Centra</Text>
            </Pressable>
          </View>
        </View>
      </View>

      {/* Bottom Floating Controls & Native Export */}
      <View style={styles.bottomSheet}>
        <GlassCard style={styles.sheetCard}>
          {viewerErr ? (
            <Text style={styles.errText}>{viewerErr}</Text>
          ) : stats ? (
            <View style={styles.dimsRow}>
              <View style={styles.dimBadge}>
                <Text style={[styles.dimAxis, { color: '#F87171' }]}>X</Text>
                <Text style={styles.dimVal}>{stats.x} mm</Text>
              </View>
              <View style={styles.dimBadge}>
                <Text style={[styles.dimAxis, { color: '#4ADE80' }]}>Y</Text>
                <Text style={styles.dimVal}>{stats.y} mm</Text>
              </View>
              <View style={styles.dimBadge}>
                <Text style={[styles.dimAxis, { color: '#38BDF8' }]}>Z</Text>
                <Text style={styles.dimVal}>{stats.z} mm</Text>
              </View>
              <View style={styles.dimMeta}>
                <Text style={styles.dimMetaText}>
                  {stats.triangles.toLocaleString('it-IT')} tri · ~{stats.volumeCm3} cm³
                </Text>
              </View>
            </View>
          ) : null}

          <View style={styles.rotateRow}>
            <Pressable onPress={() => sendCmd('rotateX')} style={styles.rotBtn}>
              <Text style={styles.rotBtnText}>Ruota X 90°</Text>
            </Pressable>
            <Pressable onPress={() => sendCmd('rotateY')} style={styles.rotBtn}>
              <Text style={styles.rotBtnText}>Ruota Y 90°</Text>
            </Pressable>
            <Pressable onPress={() => sendCmd('rotateZ')} style={styles.rotBtn}>
              <Text style={styles.rotBtnText}>Ruota Z 90°</Text>
            </Pressable>
          </View>

          <PressButton
            label={`Condividi / Esporta .${activeModel.format.toUpperCase()}`}
            icon="share-outline"
            variant="primary"
            onPress={handleShare}
          />
        </GlassCard>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.bg,
  },
  emptyWrap: {
    flex: 1,
    justifyContent: 'center',
    padding: Spacing.xl,
    paddingBottom: 110,
  },
  emptyCard: {
    alignItems: 'center',
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginTop: 12,
  },
  emptySub: {
    fontSize: 13.5,
    color: Colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    marginVertical: 10,
  },
  viewportWrap: {
    flex: 1,
    position: 'relative',
  },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(7, 10, 15, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: {
    color: Colors.textPrimary,
    fontSize: 13.5,
    fontWeight: '600',
  },
  topHud: {
    position: 'absolute',
    top: 10,
    left: 14,
    right: 14,
    gap: 8,
  },
  topHudBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: Radii.md,
  },
  hudTitleWrap: {
    flex: 1,
    marginRight: 8,
  },
  hudModelName: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  hudSource: {
    fontSize: 11.5,
    color: Colors.textSecondary,
  },
  hudChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radii.pill,
    backgroundColor: Colors.surfaceTonal,
    borderWidth: 1,
    borderColor: Colors.borderAccent,
  },
  hudChipText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: Colors.primary,
  },
  toolPillsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  toolPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radii.pill,
    backgroundColor: 'rgba(12, 18, 29, 0.82)',
    borderWidth: 1,
    borderColor: Colors.borderSpecular,
  },
  toolPillActive: {
    borderColor: Colors.primary,
    backgroundColor: Colors.surfaceTonal,
  },
  toolPillWarn: {
    borderColor: Colors.warning,
    backgroundColor: Colors.warningBg,
  },
  toolPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  bottomSheet: {
    paddingHorizontal: 14,
    paddingBottom: 104,
    paddingTop: 6,
    backgroundColor: Colors.bg,
  },
  sheetCard: {
    gap: 10,
  },
  dimsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 8,
  },
  dimBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: Colors.surfaceInput,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  dimAxis: {
    fontSize: 11,
    fontWeight: '800',
  },
  dimVal: {
    fontSize: 12.5,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  dimMeta: {
    marginLeft: 'auto',
  },
  dimMetaText: {
    fontSize: 11.5,
    color: Colors.textSecondary,
  },
  rotateRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  rotBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: Radii.sm,
    backgroundColor: Colors.surfaceInput,
    borderWidth: 1,
    borderColor: Colors.borderSpecular,
    alignItems: 'center',
  },
  rotBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  errText: {
    color: '#FECDD3',
    fontSize: 12.5,
    marginBottom: 8,
  },
});
