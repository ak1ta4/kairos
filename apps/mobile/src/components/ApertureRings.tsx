import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { useTheme } from '../theme';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const RING_SPRING = {
  damping: 16,
  stiffness: 90,
};

function clampPct(val: number): number {
  if (Number.isNaN(val)) return 0;
  return Math.max(0, Math.min(100, val));
}

export function getApertureRingColors(
  cpuPct: number,
  ramPct: number,
  tempPct: number,
  isDark: boolean
): { cpu: string; ram: string; temp: string } {
  const cpuOk = isDark ? '#34C759' : '#248A3D';
  const ramOk = isDark ? '#63D471' : '#2F9E59';
  const tempOk = isDark ? '#8EC07C' : '#427B58';
  const amber = isDark ? '#FABD2F' : '#D97706';
  const orange = isDark ? '#FE8019' : '#D65D0E';
  const red = isDark ? '#FF453A' : '#DC2626';

  return {
    cpu: cpuPct >= 88 ? red : cpuPct >= 70 ? amber : cpuOk,
    ram: ramPct >= 90 ? red : ramPct >= 78 ? amber : ramOk,
    temp: tempPct >= 84 ? red : tempPct >= 68 ? orange : tempOk,
  };
}

interface AnimatedRingProps {
  cx: number;
  cy: number;
  r: number;
  pct: number;
  color: string;
  trackColor: string;
}

function AnimatedRing({
  cx,
  cy,
  r,
  pct,
  color,
  trackColor,
}: AnimatedRingProps) {
  const circumference = 2 * Math.PI * r;
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withSpring(clampPct(pct), RING_SPRING);
  }, [pct, progress]);

  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: circumference * (1 - progress.value / 100),
  }));

  return (
    <>
      <Circle
        cx={cx}
        cy={cy}
        r={r}
        stroke={trackColor}
        strokeWidth={2.5}
        fill="none"
      />
      <AnimatedCircle
        cx={cx}
        cy={cy}
        r={r}
        stroke={color}
        strokeWidth={3.2}
        strokeLinecap="round"
        strokeDasharray={`${circumference} ${circumference}`}
        animatedProps={animatedProps}
        fill="none"
        rotation={-90}
        origin={`${cx}, ${cy}`}
      />
    </>
  );
}

interface ApertureRingsProps {
  cpuPct: number;
  ramPct: number;
  tempPct: number;
  uptimeLabel: string;
  online: boolean;
  isDark: boolean;
}

export function ApertureRings({
  cpuPct,
  ramPct,
  tempPct,
  uptimeLabel,
  online,
  isDark,
}: ApertureRingsProps) {
  const { theme } = useTheme();
  const size = 128;
  const cx = size / 2;
  const cy = size / 2;

  const trackColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.07)';
  const ringColors = getApertureRingColors(cpuPct, ramPct, tempPct, isDark);

  // Gentle breathing pulse on live status dot
  const dotScale = useSharedValue(1);
  const dotOpacity = useSharedValue(1);

  useEffect(() => {
    if (online) {
      dotScale.value = withRepeat(
        withSequence(
          withTiming(1.35, { duration: 1100, easing: Easing.inOut(Easing.ease) }),
          withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.ease) })
        ),
        -1,
        false
      );
      dotOpacity.value = withRepeat(
        withSequence(
          withTiming(0.55, { duration: 1100, easing: Easing.inOut(Easing.ease) }),
          withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.ease) })
        ),
        -1,
        false
      );
    } else {
      dotScale.value = withTiming(1, { duration: 200 });
      dotOpacity.value = withTiming(1, { duration: 200 });
    }
  }, [online, dotScale, dotOpacity]);

  const pulseDotStyle = useAnimatedStyle(() => ({
    transform: [{ scale: dotScale.value }],
    opacity: dotOpacity.value,
  }));

  return (
    <View style={styles.apertureWrap}>
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <Defs>
          <RadialGradient id="coreSphere" cx="50%" cy="35%" r="65%">
            <Stop
              offset="0%"
              stopColor={isDark ? '#24242B' : '#26262C'}
              stopOpacity="1"
            />
            <Stop
              offset="100%"
              stopColor={isDark ? '#101014' : '#111114'}
              stopOpacity="1"
            />
          </RadialGradient>
        </Defs>

        {/* Outer: CPU (Intuitive Green -> Amber -> Red) */}
        <AnimatedRing
          cx={cx}
          cy={cy}
          r={58}
          pct={cpuPct}
          color={ringColors.cpu}
          trackColor={trackColor}
        />

        {/* Middle: RAM (Intuitive Cyan-Blue -> Amber -> Red) */}
        <AnimatedRing
          cx={cx}
          cy={cy}
          r={48}
          pct={ramPct}
          color={ringColors.ram}
          trackColor={trackColor}
        />

        {/* Inner: Temp (Intuitive Emerald -> Amber -> Red) */}
        <AnimatedRing
          cx={cx}
          cy={cy}
          r={38}
          pct={tempPct}
          color={ringColors.temp}
          trackColor={trackColor}
        />

        <Circle
          cx={cx}
          cy={cy}
          r={27}
          fill="url(#coreSphere)"
          stroke={isDark ? 'rgba(52,199,89,0.28)' : 'rgba(0,0,0,0.14)'}
          strokeWidth={1}
        />
      </Svg>

      <View style={styles.apertureCenterText} pointerEvents="none">
        <Text style={styles.apertureUptime} numberOfLines={1}>
          {uptimeLabel}
        </Text>
        <Animated.View
          style={[
            styles.apertureDot,
            { backgroundColor: online ? theme.gruvGreen : theme.gruvRed },
            pulseDotStyle,
          ]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  apertureWrap: {
    width: 128,
    height: 128,
    alignItems: 'center',
    justifyContent: 'center',
  },
  apertureCenterText: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  apertureUptime: {
    color: '#ECECEE',
    fontSize: 15,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  apertureDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
});
