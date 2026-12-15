import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { BlurView } from 'expo-blur';
import { Colors, Radii, Spacing, isIOS } from '../theme/tokens';

interface GlassCardProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  tone?: 'default' | 'accent' | 'elevated';
  padded?: boolean;
}

/**
 * 2026 Hybrid Surface:
 * - On iOS: Liquid Glass BlurView with crisp specular top edge
 * - On Android: Material 3 Expressive tonal surface with clean elevation
 */
export const GlassCard: React.FC<GlassCardProps> = ({
  children,
  style,
  tone = 'default',
  padded = true,
}) => {
  const bgStyle =
    tone === 'accent'
      ? { backgroundColor: Colors.surfaceTonal, borderColor: Colors.borderAccent }
      : tone === 'elevated'
      ? { backgroundColor: Colors.surfaceElevated, borderColor: Colors.borderSpecular }
      : { backgroundColor: Colors.surface, borderColor: Colors.borderSubtle };

  if (isIOS) {
    return (
      <View style={[styles.wrapper, bgStyle, style]}>
        <BlurView intensity={38} tint="dark" style={StyleSheet.absoluteFill} />
        <View style={[styles.specularTop, tone === 'accent' && styles.specularAccent]} />
        <View style={padded ? styles.padded : undefined}>{children}</View>
      </View>
    );
  }

  return (
    <View style={[styles.wrapper, styles.androidShadow, bgStyle, padded && styles.padded, style]}>
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    borderRadius: Radii.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  padded: {
    padding: Spacing.lg,
  },
  specularTop: {
    position: 'absolute',
    top: 0,
    left: 16,
    right: 16,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  specularAccent: {
    backgroundColor: 'rgba(56, 189, 248, 0.42)',
  },
  androidShadow: {
    elevation: 3,
  },
});
