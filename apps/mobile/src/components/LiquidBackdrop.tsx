import React from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useTheme } from '../theme';

export function LiquidBackdrop() {
  const { theme } = useTheme();
  const isDark = theme.isDark;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient
        colors={theme.backdropGradient}
        locations={[0, 0.54, 1]}
        start={{ x: 0.14, y: 0 }}
        end={{ x: 0.86, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <Svg width="100%" height="100%">
        <Defs>
          <RadialGradient id="dawn" cx="12%" cy="6%" rx="78%" ry="36%">
            <Stop offset="0" stopColor={theme.accent} stopOpacity={isDark ? 0.15 : 0.08} />
            <Stop offset="0.55" stopColor={theme.accent} stopOpacity={isDark ? 0.045 : 0.025} />
            <Stop offset="1" stopColor={theme.accent} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="midBloom" cx="76%" cy="38%" rx="68%" ry="34%">
            <Stop offset="0" stopColor={theme.ambient} stopOpacity={isDark ? 0.11 : 0.055} />
            <Stop offset="1" stopColor={theme.ambient} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="haze" cx="88%" cy="84%" rx="86%" ry="42%">
            <Stop offset="0" stopColor={theme.ambient} stopOpacity={isDark ? 0.13 : 0.07} />
            <Stop offset="0.55" stopColor={theme.accent} stopOpacity={isDark ? 0.04 : 0.02} />
            <Stop offset="1" stopColor={theme.ambient} stopOpacity={0} />
          </RadialGradient>
          {isDark ? (
            <RadialGradient id="vignette" cx="50%" cy="44%" rx="74%" ry="68%">
              <Stop offset="0.58" stopColor="#000000" stopOpacity={0} />
              <Stop offset="1" stopColor="#000000" stopOpacity={0.34} />
            </RadialGradient>
          ) : null}
        </Defs>
        <Rect width="100%" height="100%" fill="url(#dawn)" />
        <Rect width="100%" height="100%" fill="url(#midBloom)" />
        <Rect width="100%" height="100%" fill="url(#haze)" />
        {isDark ? <Rect width="100%" height="100%" fill="url(#vignette)" /> : null}
      </Svg>
    </View>
  );
}
