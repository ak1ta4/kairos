import React, { useRef } from 'react';
import {
  Animated,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme';

interface GlassCardProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  radius?: number;
  strong?: boolean;
  allowOverflow?: boolean;
}

export function GlassCard({
  children,
  style,
  contentStyle,
  radius = 18,
  strong = false,
  allowOverflow = false,
}: GlassCardProps) {
  const { theme } = useTheme();

  return (
    <View
      style={[
        styles.cardShadow,
        {
          borderRadius: radius,
          shadowColor: theme.shadowColor,
          shadowOpacity: theme.isDark ? 0.22 : 0.055,
        },
        style,
      ]}
    >
      <View
        style={[
          styles.cardClip,
          allowOverflow && styles.cardOverflowVisible,
          {
            borderRadius: radius,
            borderColor: strong ? theme.glassBorderStrong : theme.glassBorder,
            backgroundColor: strong ? theme.glassFillStrong : theme.glassFill,
          },
        ]}
      >
        {theme.isDark && (
          <View
            pointerEvents="none"
            style={[
              styles.topInnerHighlight,
              { backgroundColor: theme.glassHighlight },
            ]}
          />
        )}
        <View style={[styles.cardContent, contentStyle]}>{children}</View>
      </View>
    </View>
  );
}

interface GlassButtonProps {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'glass' | 'danger' | 'success';
  icon?: keyof typeof Ionicons.glyphMap;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
}

export function GlassButton({
  label,
  onPress,
  variant = 'glass',
  icon,
  disabled = false,
  style,
  compact = false,
}: GlassButtonProps) {
  const { theme } = useTheme();
  const scaleAnim = useRef(new Animated.Value(1)).current;

  const isPrimary = variant === 'primary';
  const isSemantic = variant === 'danger' || variant === 'success';
  const bgColor = isPrimary
    ? theme.accent
    : variant === 'danger'
      ? theme.danger
      : variant === 'success'
        ? (theme.isDark ? theme.success : '#187038')
        : theme.glassFillStrong;

  const textColor = isPrimary
    ? theme.accentText
    : isSemantic
      ? (theme.isDark ? '#101010' : '#FFFFFF')
      : theme.text;

  const borderColor = isPrimary
    ? theme.accent
    : isSemantic
      ? 'rgba(255,255,255,0.16)'
      : theme.glassBorder;

  const handlePressIn = () => {
    if (disabled) return;
    Animated.spring(scaleAnim, {
      toValue: 0.97,
      useNativeDriver: true,
      speed: 38,
      bounciness: 0,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(scaleAnim, {
      toValue: 1,
      useNativeDriver: true,
      speed: 28,
      bounciness: 4,
    }).start();
  };

  const handlePress = () => {
    if (disabled) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onPress();
  };

  return (
    <Animated.View style={[{ transform: [{ scale: scaleAnim }] }, style]}>
      <Pressable
        onPress={handlePress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        disabled={disabled}
        pressRetentionOffset={{ top: 10, left: 10, bottom: 10, right: 10 }}
        style={[
          styles.buttonBase,
          compact && styles.buttonCompact,
          {
            backgroundColor: bgColor,
            borderColor,
            opacity: disabled ? 0.45 : 1,
          },
        ]}
      >
        {icon && <Ionicons name={icon} size={compact ? 16 : 18} color={textColor} />}
        <Text
          style={[
            styles.buttonLabel,
            compact && styles.buttonLabelCompact,
            { color: textColor },
          ]}
          numberOfLines={1}
        >
          {label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

interface GlassIconButtonProps {
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  size?: number;
  iconSize?: number;
  active?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

export function GlassIconButton({
  icon,
  onPress,
  size = 44,
  iconSize = 20,
  active = false,
  accessibilityLabel,
  style,
}: GlassIconButtonProps) {
  const { theme } = useTheme();
  const scaleAnim = useRef(new Animated.Value(1)).current;

  const handlePressIn = () => {
    Animated.spring(scaleAnim, {
      toValue: 0.94,
      useNativeDriver: true,
      speed: 40,
      bounciness: 0,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(scaleAnim, {
      toValue: 1,
      useNativeDriver: true,
      speed: 28,
      bounciness: 4,
    }).start();
  };

  const handlePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onPress();
  };

  return (
    <Animated.View style={[{ transform: [{ scale: scaleAnim }] }, style]}>
      <Pressable
        onPress={handlePress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        pressRetentionOffset={{ top: 10, left: 10, bottom: 10, right: 10 }}
        style={[
          styles.iconBtn,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: active ? theme.accent : theme.glassFill,
            borderColor: active ? theme.accent : theme.glassBorder,
          },
        ]}
      >
        <Ionicons
          name={icon}
          size={iconSize}
          color={active ? theme.accentText : theme.text}
        />
      </Pressable>
    </Animated.View>
  );
}

export interface SegmentedOption<T extends string> {
  key: T;
  label: string;
}

interface GlassSegmentedControlProps<T extends string> {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  style?: StyleProp<ViewStyle>;
}

export function GlassSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  style,
}: GlassSegmentedControlProps<T>) {
  const { theme } = useTheme();

  return (
    <View
      style={[
        styles.segmentOuter,
        {
          backgroundColor: theme.glassFill,
          borderColor: theme.glassBorder,
        },
        style,
      ]}
    >
      {options.map((opt) => {
        const active = opt.key === value;
        return (
          <Pressable
            key={opt.key}
            onPress={() => {
              if (!active) {
                Haptics.selectionAsync().catch(() => {});
                onChange(opt.key);
              }
            }}
            style={({ pressed }) => [
              styles.segmentItem,
              active && { backgroundColor: theme.accent },
              pressed && !active && { opacity: 0.72 },
            ]}
          >
            <Text
              style={[
                styles.segmentLabel,
                {
                  color: active ? theme.accentText : theme.textSecondary,
                  fontWeight: active ? '700' : '600',
                },
              ]}
              numberOfLines={1}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

interface GlassSheetModalProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  scrollEnabled?: boolean;
  children: React.ReactNode;
}

export function GlassSheetModal({
  visible,
  onClose,
  title,
  subtitle,
  scrollEnabled = true,
  children,
}: GlassSheetModalProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardAvoidingView
        style={styles.sheetRoot}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable
          style={[styles.sheetScrim, { backgroundColor: theme.sheetBackdrop }]}
          onPress={onClose}
        />
        <View
          style={[
            styles.sheetContainer,
            {
              backgroundColor: theme.sheetFill,
              borderColor: theme.glassBorder,
              paddingBottom: Math.max(insets.bottom, 16) + 8,
            },
          ]}
        >
          <View style={styles.grabberRow}>
            <View
              style={[
                styles.grabber,
                { backgroundColor: theme.textTertiary },
              ]}
            />
          </View>
          <View style={styles.sheetHeader}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.sheetTitle, { color: theme.text }]}>{title}</Text>
              {subtitle ? (
                <Text style={[styles.sheetSubtitle, { color: theme.textSecondary }]}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
            <GlassIconButton
              icon="close"
              onPress={onClose}
              size={36}
              iconSize={18}
              accessibilityLabel="Cerrar"
            />
          </View>
          <ScrollView
            scrollEnabled={scrollEnabled}
            showsVerticalScrollIndicator={false}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.sheetBody}
          >
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  cardShadow: {
    shadowOffset: { width: 0, height: 8 },
    shadowRadius: 14,
    elevation: 4,
  },
  cardClip: {
    overflow: 'hidden',
    borderWidth: 1,
  },
  cardOverflowVisible: {
    overflow: 'visible',
  },
  topInnerHighlight: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 1,
  },
  cardContent: {
    padding: 16,
  },
  buttonBase: {
    minHeight: 44,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 999,
    borderWidth: 1,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  buttonCompact: {
    minHeight: 38,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  buttonLabel: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  buttonLabelCompact: {
    fontSize: 13,
  },
  iconBtn: {
    overflow: 'hidden',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentOuter: {
    flexDirection: 'row',
    borderRadius: 999,
    borderWidth: 1,
    padding: 4,
    overflow: 'hidden',
  },
  segmentItem: {
    flex: 1,
    minHeight: 36,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  segmentLabel: {
    fontSize: 13,
    letterSpacing: -0.1,
  },
  sheetRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheetScrim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  sheetContainer: {
    maxHeight: '88%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderBottomWidth: 0,
    overflow: 'hidden',
  },
  grabberRow: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 6,
  },
  grabber: {
    width: 38,
    height: 4,
    borderRadius: 999,
    opacity: 0.5,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 12,
    gap: 12,
  },
  sheetTitle: {
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  sheetSubtitle: {
    fontSize: 13,
    marginTop: 2,
  },
  sheetBody: {
    paddingHorizontal: 20,
    paddingBottom: 12,
    gap: 14,
  },
});
