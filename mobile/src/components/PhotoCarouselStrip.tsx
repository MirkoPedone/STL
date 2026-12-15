import React from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Radii, Spacing, hapticTap } from '../theme/tokens';
import type { MobilePhoto, ViewRole } from '../types/models';
import { PressButton } from './PressButton';

const ROLE_LABELS = ['Fronte', 'Retro', 'Sinistra', 'Destra'];

interface PhotoCarouselStripProps {
  photos: MobilePhoto[];
  maxPhotos: number;
  title: string;
  subtitle: string;
  onAddPhotos: (next: MobilePhoto[]) => void;
  onRemovePhoto: (id: string) => void;
  onOpenCamera: () => void;
  onGenerateMissingViews?: () => void;
  generatingViews?: boolean;
  generateViewsDisabled?: boolean;
  generateViewsNotice?: string | null;
  generateViewsError?: string | null;
}

export const PhotoCarouselStrip: React.FC<PhotoCarouselStripProps> = ({
  photos,
  maxPhotos,
  title,
  subtitle,
  onAddPhotos,
  onRemovePhoto,
  onOpenCamera,
  onGenerateMissingViews,
  generatingViews = false,
  generateViewsDisabled = false,
  generateViewsNotice = null,
  generateViewsError = null,
}) => {
  const remaining = Math.max(0, maxPhotos - photos.length);

  const handlePickGallery = async () => {
    if (remaining <= 0) return;
    hapticTap();
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: remaining > 1,
      selectionLimit: remaining,
      quality: 0.88,
    });
    if (res.canceled || !res.assets?.length) return;

    const roles: ViewRole[] = ['front', 'back', 'left', 'right'];
    const mapped: MobilePhoto[] = res.assets.slice(0, remaining).map((asset, idx) => ({
      id: `gal_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      uri: asset.uri,
      name: asset.fileName || `foto_${photos.length + idx + 1}.jpg`,
      mimeType: asset.mimeType || 'image/jpeg',
      role: roles[Math.min(photos.length + idx, roles.length - 1)],
    }));
    onAddPhotos(mapped);
  };

  const missingCount = maxPhotos - photos.length;
  const geminiBtnLabel =
    photos.length === 1 && maxPhotos === 4
      ? 'Genera Retro, Sinistra e Destra con Gemini'
      : photos.length === 1 && maxPhotos === 3
      ? 'Genera Retro e Profilo Laterale con Gemini'
      : `Genera le ${missingCount} viste mancanti con Gemini`;

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>{title}</Text>
        <View style={styles.counterPill}>
          <Text style={styles.counterText}>
            {photos.length}/{maxPhotos}
          </Text>
        </View>
      </View>
      <Text style={styles.subtitle}>{subtitle}</Text>

      {/* Capture / Import Action Row */}
      {remaining > 0 && (
        <View style={styles.actionsRow}>
          <PressButton
            label="Fotocamera 3D"
            icon="camera"
            variant="ghost"
            compact
            onPress={onOpenCamera}
            style={{ flex: 1 }}
          />
          <PressButton
            label="Galleria"
            icon="images"
            variant="secondary"
            compact
            onPress={handlePickGallery}
            style={{ flex: 1 }}
          />
        </View>
      )}

      {/* Photo Thumbnails */}
      {photos.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.thumbRow}
        >
          {photos.map((photo, idx) => (
            <View key={photo.id} style={styles.thumbCard}>
              <Image source={{ uri: photo.uri }} style={styles.thumbImg} />
              <View style={styles.roleBadge}>
                <Text style={styles.roleText}>
                  {ROLE_LABELS[idx] ?? `Vista ${idx + 1}`}
                </Text>
              </View>
              {photo.generatedByAi && (
                <View style={styles.aiTag}>
                  <Ionicons name="sparkles" size={10} color="#FFFFFF" />
                  <Text style={styles.aiTagText}>AI</Text>
                </View>
              )}
              <Pressable
                onPress={() => {
                  hapticTap();
                  onRemovePhoto(photo.id);
                }}
                style={styles.removeBtn}
                accessibilityLabel={`Rimuovi foto ${idx + 1}`}
              >
                <Ionicons name="close" size={14} color="#FFFFFF" />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      )}

      {/* 1-Tap Gemini Missing Views Button */}
      {onGenerateMissingViews && photos.length > 0 && remaining > 0 && (
        <PressButton
          label={generatingViews ? 'Gemini sta generando le viste...' : geminiBtnLabel}
          icon="sparkles"
          variant="ai"
          compact
          loading={generatingViews}
          disabled={generateViewsDisabled}
          onPress={onGenerateMissingViews}
        />
      )}

      {generateViewsError && (
        <View style={[styles.banner, styles.bannerErr]}>
          <Ionicons name="alert-circle" size={16} color={Colors.danger} />
          <Text style={[styles.bannerText, { color: '#FECDD3' }]}>{generateViewsError}</Text>
        </View>
      )}

      {generateViewsNotice && (
        <View style={[styles.banner, styles.bannerOk]}>
          <Ionicons name="sparkles" size={15} color={Colors.success} />
          <Text style={[styles.bannerText, { color: '#BBF7D0' }]}>{generateViewsNotice}</Text>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: Spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.textPrimary,
    letterSpacing: -0.2,
  },
  counterPill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: Radii.pill,
    backgroundColor: Colors.surfaceTonal,
    borderWidth: 1,
    borderColor: Colors.borderAccent,
  },
  counterText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primary,
  },
  subtitle: {
    fontSize: 13,
    color: Colors.textSecondary,
    lineHeight: 18,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 2,
  },
  thumbRow: {
    gap: 10,
    paddingVertical: 4,
  },
  thumbCard: {
    width: 96,
    height: 96,
    borderRadius: Radii.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: Colors.borderSpecular,
    backgroundColor: Colors.surfaceInput,
    position: 'relative',
  },
  thumbImg: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  roleBadge: {
    position: 'absolute',
    left: 5,
    bottom: 5,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(7, 10, 15, 0.82)',
  },
  roleText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: Colors.primary,
  },
  aiTag: {
    position: 'absolute',
    left: 5,
    top: 5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(99, 102, 241, 0.9)',
  },
  aiTagText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  removeBtn: {
    position: 'absolute',
    right: 5,
    top: 5,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(7, 10, 15, 0.82)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: Radii.sm,
    borderWidth: 1,
  },
  bannerErr: {
    backgroundColor: Colors.dangerBg,
    borderColor: Colors.dangerBorder,
  },
  bannerOk: {
    backgroundColor: Colors.successBg,
    borderColor: Colors.successBorder,
  },
  bannerText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 17,
  },
});
