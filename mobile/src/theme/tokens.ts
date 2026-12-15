import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';

/**
 * 2026 Hybrid Design System:
 * - iOS: Liquid Glass frosted depth, crisp specular 1px borders, subtle spring haptics
 * - Android: Material 3 Expressive tonal elevation, pill containers, dynamic ripple
 */
export const isIOS = Platform.OS === 'ios';

export const Colors = {
  bg: '#070A0F',
  bgAmbientTop: '#0E1A2B',
  bgAmbientBottom: '#070A0F',

  // Tonal & Glass surfaces
  surface: isIOS ? 'rgba(20, 27, 39, 0.72)' : '#121926',
  surfaceElevated: isIOS ? 'rgba(28, 37, 54, 0.84)' : '#1A2334',
  surfaceTonal: isIOS ? 'rgba(56, 189, 248, 0.11)' : '#14263B',
  surfaceInput: isIOS ? 'rgba(11, 16, 25, 0.82)' : '#0C121D',

  // Specular & tonal borders
  borderSubtle: isIOS ? 'rgba(255, 255, 255, 0.09)' : 'rgba(148, 163, 184, 0.14)',
  borderSpecular: isIOS ? 'rgba(255, 255, 255, 0.17)' : 'rgba(148, 163, 184, 0.22)',
  borderAccent: 'rgba(56, 189, 248, 0.45)',

  // Expressive brand accents
  primary: '#38BDF8',
  primaryDeep: '#0284C7',
  primaryGradient: ['#38BDF8', '#0284C7'] as const,
  aiGradient: ['#6366F1', '#38BDF8'] as const,
  success: '#22C55E',
  successBg: 'rgba(34, 197, 94, 0.14)',
  successBorder: 'rgba(34, 197, 94, 0.35)',
  warning: '#F59E0B',
  warningBg: 'rgba(245, 158, 11, 0.14)',
  warningBorder: 'rgba(245, 158, 11, 0.36)',
  danger: '#F43F5E',
  dangerBg: 'rgba(244, 63, 94, 0.14)',
  dangerBorder: 'rgba(244, 63, 94, 0.36)',

  // Typography
  textPrimary: '#F1F5F9',
  textSecondary: '#94A3B8',
  textMuted: '#64748B',
  textOnAccent: '#04121F',
} as const;

export const Radii = {
  sm: isIOS ? 12 : 10,
  md: isIOS ? 18 : 16,
  lg: isIOS ? 24 : 22,
  pill: 999,
} as const;

export const Spacing = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
} as const;

export const hapticTap = () => {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
};

export const hapticSelection = () => {
  Haptics.selectionAsync().catch(() => {});
};

export const hapticSuccess = () => {
  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
};

export const hapticError = () => {
  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
};
