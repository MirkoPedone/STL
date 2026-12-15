import React, { useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors, Radii, hapticSuccess, hapticTap } from '../theme/tokens';
import type { MobilePhoto, ViewRole } from '../types/models';
import { PressButton } from './PressButton';

const ROLE_SEQUENCE: Array<{ role: ViewRole; label: string; tip: string }> = [
  { role: 'front', label: 'Fronte', tip: 'Inquadra l’oggetto di fronte, ben centrato e su sfondo pulito.' },
  { role: 'retro' as unknown as ViewRole, label: 'Retro', tip: 'Ruota l’oggetto di 180° mantenendo la stessa distanza.' },
  { role: 'left', label: 'Sinistra', tip: 'Profilo laterale sinistro (90°), stessa altezza fotocamera.' },
  { role: 'right', label: 'Destra', tip: 'Profilo laterale destro (90°), nessuna ombra dura.' },
].map((item, idx) => ({
  ...item,
  role: (['front', 'back', 'left', 'right'] as ViewRole[])[idx],
}));

interface GuidedCameraModalProps {
  visible: boolean;
  existingCount: number;
  maxPhotos: number;
  onCapture: (photo: MobilePhoto) => void;
  onClose: () => void;
}

export const GuidedCameraModal: React.FC<GuidedCameraModalProps> = ({
  visible,
  existingCount,
  maxPhotos,
  onCapture,
  onClose,
}) => {
  const [permission, requestPermission] = useCameraPermissions();
  const [flashOn, setFlashOn] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const cameraRef = useRef<CameraView | null>(null);

  const activeIdx = Math.min(existingCount, ROLE_SEQUENCE.length - 1);
  const activeMeta = ROLE_SEQUENCE[activeIdx];

  const handleTakePicture = async () => {
    if (!cameraRef.current || capturing) return;
    setCapturing(true);
    hapticTap();
    try {
      const pic = await cameraRef.current.takePictureAsync({
        quality: 0.85,
        skipProcessing: false,
      });
      if (pic?.uri) {
        hapticSuccess();
        onCapture({
          id: `cam_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          uri: pic.uri,
          name: `vista_${activeMeta.label.toLowerCase()}.jpg`,
          mimeType: 'image/jpeg',
          role: activeMeta.role,
        });
        if (existingCount + 1 >= maxPhotos) {
          onClose();
        }
      }
    } finally {
      setCapturing(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={styles.root}>
        {!permission?.granted ? (
          <SafeAreaView style={styles.permContainer}>
            <Ionicons name="camera-outline" size={54} color={Colors.primary} />
            <Text style={styles.permTitle}>Fotocamera Guidata 3D</Text>
            <Text style={styles.permText}>
              Consenti l’accesso alla fotocamera per scattare viste coerenti (Fronte, Retro, Sinistra, Destra) pronte per la ricostruzione 3D.
            </Text>
            <PressButton label="Consenti Fotocamera" icon="camera" onPress={requestPermission} />
            <PressButton label="Chiudi" variant="secondary" onPress={onClose} style={{ marginTop: 10 }} />
          </SafeAreaView>
        ) : (
          <View style={styles.cameraWrap}>
            <CameraView
              ref={cameraRef}
              style={StyleSheet.absoluteFill}
              facing="back"
              enableTorch={flashOn}
            />

            {/* Top HUD */}
            <SafeAreaView style={styles.topHud} edges={['top']}>
              <Pressable onPress={onClose} style={styles.hudCircleBtn} accessibilityLabel="Chiudi fotocamera">
                <Ionicons name="close" size={24} color="#FFFFFF" />
              </Pressable>

              <View style={styles.anglePill}>
                <Ionicons name="scan-outline" size={15} color={Colors.primary} />
                <Text style={styles.anglePillText}>
                  Vista {Math.min(existingCount + 1, maxPhotos)}/{maxPhotos} · {activeMeta.label}
                </Text>
              </View>

              <Pressable
                onPress={() => {
                  hapticTap();
                  setFlashOn((v) => !v);
                }}
                style={[styles.hudCircleBtn, flashOn && styles.hudCircleActive]}
                accessibilityLabel="Torcia"
              >
                <Ionicons name={flashOn ? 'flash' : 'flash-off'} size={20} color="#FFFFFF" />
              </Pressable>
            </SafeAreaView>

            {/* Guided Reticle Frame */}
            <View style={styles.reticleArea} pointerEvents="none">
              <View style={styles.reticleBox}>
                <View style={[styles.corner, styles.tl]} />
                <View style={[styles.corner, styles.tr]} />
                <View style={[styles.corner, styles.bl]} />
                <View style={[styles.corner, styles.br]} />
                <View style={styles.crosshairH} />
                <View style={styles.crosshairV} />
              </View>
              <View style={styles.tipBanner}>
                <Text style={styles.tipText}>{activeMeta.tip}</Text>
              </View>
            </View>

            {/* Bottom Controls */}
            <SafeAreaView style={styles.bottomHud} edges={['bottom']}>
              <View style={styles.dotsRow}>
                {ROLE_SEQUENCE.slice(0, maxPhotos).map((item, i) => (
                  <View
                    key={item.role}
                    style={[
                      styles.stepChip,
                      i < existingCount && styles.stepChipDone,
                      i === activeIdx && styles.stepChipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.stepChipText,
                        (i < existingCount || i === activeIdx) && styles.stepChipTextBright,
                      ]}
                    >
                      {i < existingCount ? '✓ ' : ''}
                      {item.label}
                    </Text>
                  </View>
                ))}
              </View>

              <View style={styles.shutterRow}>
                <Pressable onPress={onClose} style={styles.doneBtn}>
                  <Text style={styles.doneBtnText}>Fine ({existingCount})</Text>
                </Pressable>

                <Pressable
                  onPress={handleTakePicture}
                  disabled={capturing}
                  style={({ pressed }) => [
                    styles.shutterOuter,
                    pressed && { transform: [{ scale: 0.94 }] },
                  ]}
                  accessibilityLabel="Scatta foto"
                >
                  <View style={[styles.shutterInner, capturing && { opacity: 0.5 }]} />
                </Pressable>

                <View style={{ width: 84 }} />
              </View>
            </SafeAreaView>
          </View>
        )}
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000000',
  },
  permContainer: {
    flex: 1,
    backgroundColor: Colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 14,
  },
  permTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  permText: {
    fontSize: 14,
    color: Colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 8,
  },
  cameraWrap: {
    flex: 1,
    justifyContent: 'space-between',
  },
  topHud: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  hudCircleBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(10, 15, 24, 0.65)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hudCircleActive: {
    backgroundColor: 'rgba(56, 189, 248, 0.35)',
    borderColor: Colors.primary,
  },
  anglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radii.pill,
    backgroundColor: 'rgba(10, 15, 24, 0.75)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.45)',
  },
  anglePillText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  reticleArea: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 18,
  },
  reticleBox: {
    width: 260,
    height: 260,
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  corner: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderColor: Colors.primary,
  },
  tl: { top: 0, left: 0, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: 12 },
  tr: { top: 0, right: 0, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: 12 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: 12 },
  br: { bottom: 0, right: 0, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: 12 },
  crosshairH: {
    width: 18,
    height: 1.5,
    backgroundColor: 'rgba(255,255,255,0.5)',
    position: 'absolute',
  },
  crosshairV: {
    width: 1.5,
    height: 18,
    backgroundColor: 'rgba(255,255,255,0.5)',
    position: 'absolute',
  },
  tipBanner: {
    backgroundColor: 'rgba(10, 15, 24, 0.72)',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: Radii.pill,
    maxWidth: '86%',
  },
  tipText: {
    color: '#E2E8F0',
    fontSize: 12.5,
    textAlign: 'center',
    fontWeight: '500',
  },
  bottomHud: {
    backgroundColor: 'rgba(7, 10, 15, 0.78)',
    paddingTop: 14,
    paddingBottom: 16,
    paddingHorizontal: 16,
    gap: 16,
  },
  dotsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  stepChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radii.pill,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  stepChipActive: {
    backgroundColor: 'rgba(56, 189, 248, 0.25)',
    borderWidth: 1,
    borderColor: Colors.primary,
  },
  stepChipDone: {
    backgroundColor: Colors.successBg,
    borderWidth: 1,
    borderColor: Colors.successBorder,
  },
  stepChipText: {
    color: Colors.textSecondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  stepChipTextBright: {
    color: '#FFFFFF',
  },
  shutterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  doneBtn: {
    width: 84,
    paddingVertical: 10,
    borderRadius: Radii.pill,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
  },
  doneBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  shutterOuter: {
    width: 74,
    height: 74,
    borderRadius: 37,
    borderWidth: 4,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterInner: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#FFFFFF',
  },
});
