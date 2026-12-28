import React, { useEffect, useRef, useState } from 'react';
import {
  type LayoutChangeEvent,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme';

export type DockTabKey = 'control' | 'devices' | 'subscriptions' | 'reminders';

export interface LiquidDockTab {
  key: DockTabKey;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
}

interface LiquidTabBarProps {
  tabs: LiquidDockTab[];
  activeTab: string;
  onSelectTab: (key: DockTabKey) => void;
  onSelectAi: () => void;
  aiActive: boolean;
  bottomOffset: number;
}

interface TabMeasurement {
  x: number;
  width: number;
}

const SPRING_CONFIG = {
  damping: 15,
  stiffness: 190,
  mass: 0.8,
};

function AnimatedTabIcon({
  name,
  isActive,
  color,
}: {
  name: keyof typeof Ionicons.glyphMap;
  isActive: boolean;
  color: string;
}) {
  const iconScale = useSharedValue(1);

  useEffect(() => {
    if (isActive) {
      iconScale.value = withSequence(
        withTiming(1.12, { duration: 100, easing: Easing.out(Easing.quad) }),
        withSpring(1, { damping: 14, stiffness: 220, mass: 0.7 })
      );
    } else {
      iconScale.value = withTiming(1, { duration: 100 });
    }
  }, [isActive, iconScale]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: iconScale.value }],
  }));

  return (
    <Animated.View style={animStyle}>
      <Ionicons name={name} size={20} color={color} />
    </Animated.View>
  );
}

export function LiquidTabBar({
  tabs,
  activeTab,
  onSelectTab,
  onSelectAi,
  aiActive,
  bottomOffset,
}: LiquidTabBarProps) {
  const { theme } = useTheme();
  const [measurements, setMeasurements] = useState<
    Partial<Record<DockTabKey, TabMeasurement>>
  >({});

  const indicatorX = useSharedValue(0);
  const indicatorWidth = useSharedValue(0);
  const indicatorOpacity = useSharedValue(0);
  const dropletScaleX = useSharedValue(1);
  const hasInitialized = useRef(false);

  const isDockActive = tabs.some((t) => t.key === activeTab);

  useEffect(() => {
    if (!isDockActive) {
      indicatorOpacity.value = withTiming(0, { duration: 150 });
      return;
    }

    const m = measurements[activeTab as DockTabKey];
    if (!m || m.width <= 0) return;

    if (!hasInitialized.current) {
      hasInitialized.current = true;
      indicatorX.value = m.x;
      indicatorWidth.value = m.width;
      indicatorOpacity.value = withTiming(1, { duration: 160 });
      return;
    }

    indicatorOpacity.value = withTiming(1, { duration: 140 });
    indicatorX.value = withSpring(m.x, SPRING_CONFIG);
    indicatorWidth.value = withSpring(m.width, SPRING_CONFIG);
    dropletScaleX.value = withSequence(
      withTiming(1.18, {
        duration: 110,
        easing: Easing.out(Easing.quad),
      }),
      withSpring(1, {
        damping: 15,
        stiffness: 220,
        mass: 0.75,
      })
    );
  }, [
    activeTab,
    isDockActive,
    measurements,
    indicatorX,
    indicatorWidth,
    indicatorOpacity,
    dropletScaleX,
  ]);

  const dropletStyle = useAnimatedStyle(() => ({
    opacity: indicatorOpacity.value,
    width: indicatorWidth.value,
    transform: [
      { translateX: indicatorX.value },
      { scaleX: dropletScaleX.value },
    ],
  }));

  const handleTabLayout = (key: DockTabKey) => (e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    setMeasurements((prev) => {
      const existing = prev[key];
      if (
        existing &&
        Math.abs(existing.x - x) < 0.5 &&
        Math.abs(existing.width - width) < 0.5
      ) {
        return prev;
      }
      return { ...prev, [key]: { x, width } };
    });
  };

  return (
    <View
      pointerEvents="box-none"
      style={[styles.bottomBarWrap, { bottom: bottomOffset }]}
    >
      <View
        style={[
          styles.dockPill,
          {
            backgroundColor: theme.glassFillStrong,
            borderColor: theme.glassBorder,
            shadowColor: theme.shadowColor,
            shadowOpacity: theme.isDark ? 0.42 : 0.1,
          },
        ]}
      >
        {/* Warm Gruvbox-tinted frosted liquid-glass droplet indicator */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.droplet,
            {
              backgroundColor: theme.isDark
                ? 'rgba(254, 128, 25, 0.14)'
                : 'rgba(214, 93, 14, 0.12)',
              borderColor: theme.isDark
                ? 'rgba(254, 128, 25, 0.22)'
                : 'rgba(214, 93, 14, 0.28)',
              shadowColor: theme.shadowColor,
              shadowOpacity: theme.isDark ? 0.28 : 0.08,
            },
            dropletStyle,
          ]}
        />

        {tabs.map((tab) => {
          const isActive = activeTab === tab.key;
          return (
            <Pressable
              key={tab.key}
              onLayout={handleTabLayout(tab.key)}
              onPress={() => {
                if (!isActive) {
                  Haptics.selectionAsync().catch(() => {});
                  onSelectTab(tab.key);
                }
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
              style={({ pressed }) => [
                styles.dockItem,
                pressed && !isActive && { opacity: 0.72 },
              ]}
            >
              <AnimatedTabIcon
                name={isActive ? tab.activeIcon : tab.icon}
                isActive={isActive}
                color={isActive ? theme.accent : theme.textSecondary}
              />
              <Text
                style={[
                  styles.dockLabel,
                  {
                    color: isActive ? theme.accent : theme.textSecondary,
                    fontWeight: isActive ? '700' : '600',
                  },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Detached Circular IA Button */}
      <Pressable
        onPress={() => {
          Haptics.selectionAsync().catch(() => {});
          onSelectAi();
        }}
        accessibilityLabel="Asistente IA"
        accessibilityRole="button"
        style={({ pressed }) => [
          styles.aiOrb,
          {
            backgroundColor: aiActive ? theme.accent : theme.glassFillStrong,
            borderColor: aiActive ? theme.accent : theme.glassBorder,
            shadowColor: theme.shadowColor,
            shadowOpacity: theme.isDark ? 0.42 : 0.1,
            transform: [{ scale: pressed ? 0.94 : 1 }],
            opacity: pressed ? 0.88 : 1,
          },
        ]}
      >
        <Ionicons
          name={aiActive ? 'sparkles' : 'sparkles-outline'}
          size={22}
          color={aiActive ? theme.accentText : theme.text}
        />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bottomBarWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    zIndex: 20,
  },
  dockPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: 62,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 6,
    gap: 4,
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 12 },
    shadowRadius: 24,
    elevation: 10,
  },
  droplet: {
    position: 'absolute',
    top: 5,
    bottom: 5,
    left: 0,
    borderRadius: 999,
    borderWidth: 1,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 10,
    elevation: 2,
  },
  dockItem: {
    flex: 1,
    height: 50,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    gap: 2,
    zIndex: 2,
  },
  dockLabel: {
    fontSize: 10.5,
    letterSpacing: -0.15,
  },
  aiOrb: {
    width: 62,
    height: 62,
    borderRadius: 31,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 12 },
    shadowRadius: 24,
    elevation: 10,
  },
});
