import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useTheme } from '../theme';

interface AnimatedBarProps {
  pct: number;
  color?: string;
  height?: number;
}

function clampPct(val: number): number {
  if (Number.isNaN(val)) return 0;
  return Math.max(0, Math.min(100, val));
}

export function AnimatedBar({ pct, color, height = 4 }: AnimatedBarProps) {
  const { theme } = useTheme();
  const safePct = clampPct(pct);
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withSpring(safePct, {
      damping: 18,
      stiffness: 120,
      mass: 0.9,
    });
  }, [safePct, progress]);

  const resolvedColor =
    color ??
    (safePct > 85
      ? theme.gruvRed
      : safePct >= 70
        ? theme.gruvYellow
        : theme.accent);

  const fillStyle = useAnimatedStyle(() => ({
    width: `${progress.value}%`,
  }));

  return (
    <View
      style={[
        styles.track,
        {
          height,
          borderRadius: height / 2,
          backgroundColor: theme.isDark
            ? 'rgba(255,255,255,0.08)'
            : 'rgba(0,0,0,0.07)',
        },
      ]}
    >
      <Animated.View
        style={[
          styles.fill,
          {
            height,
            borderRadius: height / 2,
            backgroundColor: resolvedColor,
          },
          fillStyle,
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    width: '100%',
    overflow: 'hidden',
  },
  fill: {
    minWidth: 0,
  },
});
