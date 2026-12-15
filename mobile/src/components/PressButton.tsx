import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Radii, hapticTap, isIOS } from '../theme/tokens';

export type ButtonVariant = 'primary' | 'ai' | 'secondary' | 'ghost' | 'danger';

interface PressButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  icon?: keyof typeof Ionicons.glyphMap;
  loading?: boolean;
  disabled?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

export const PressButton: React.FC<PressButtonProps> = ({
  label,
  onPress,
  variant = 'primary',
  icon,
  loading = false,
  disabled = false,
  compact = false,
  style,
}) => {
  const isDisabled = disabled || loading;

  const handlePress = () => {
    if (isDisabled) return;
    hapticTap();
    onPress();
  };

  const isGradient = variant === 'primary' || variant === 'ai';
  const textColor =
    variant === 'primary'
      ? Colors.textOnAccent
      : variant === 'ai'
      ? '#FFFFFF'
      : variant === 'danger'
      ? Colors.danger
      : Colors.textPrimary;

  const innerContent = (
    <View style={[styles.content, compact && styles.contentCompact]}>
      {loading ? (
        <ActivityIndicator size="small" color={textColor} />
      ) : icon ? (
        <Ionicons name={icon} size={compact ? 16 : 19} color={textColor} />
      ) : null}
      <Text
        style={[
          styles.label,
          compact && styles.labelCompact,
          { color: textColor },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </View>
  );

  return (
    <Pressable
      onPress={handlePress}
      disabled={isDisabled}
      android_ripple={
        !isIOS
          ? {
              color: isGradient ? 'rgba(255,255,255,0.22)' : 'rgba(56,189,248,0.18)',
              borderless: false,
            }
          : undefined
      }
      style={({ pressed }) => [
        styles.base,
        compact && styles.baseCompact,
        variant === 'secondary' && styles.secondary,
        variant === 'ghost' && styles.ghost,
        variant === 'danger' && styles.danger,
        pressed && !isDisabled && styles.pressed,
        isDisabled && styles.disabled,
        style,
      ]}
    >
      {isGradient ? (
        <LinearGradient
          colors={variant === 'ai' ? Colors.aiGradient : Colors.primaryGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.gradientFill, compact && styles.baseCompact]}
        >
          {innerContent}
        </LinearGradient>
      ) : (
        innerContent
      )}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  base: {
    borderRadius: Radii.pill,
    overflow: 'hidden',
    minHeight: 50,
    justifyContent: 'center',
  },
  baseCompact: {
    minHeight: 38,
  },
  gradientFill: {
    minHeight: 50,
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  secondary: {
    backgroundColor: Colors.surfaceElevated,
    borderWidth: 1,
    borderColor: Colors.borderSpecular,
    paddingHorizontal: 16,
  },
  ghost: {
    backgroundColor: 'rgba(56, 189, 248, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.28)',
    paddingHorizontal: 14,
  },
  danger: {
    backgroundColor: Colors.dangerBg,
    borderWidth: 1,
    borderColor: Colors.dangerBorder,
    paddingHorizontal: 14,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  contentCompact: {
    gap: 6,
  },
  label: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  labelCompact: {
    fontSize: 13,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.86,
    transform: [{ scale: 0.985 }],
  },
  disabled: {
    opacity: 0.45,
  },
});
