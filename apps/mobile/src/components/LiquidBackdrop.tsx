import React from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useTheme } from '../theme';

export function LiquidBackdrop() {
  const { theme } = useTheme();
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient colors={theme.backdropGradient} style={StyleSheet.absoluteFill} />
      <Svg width="100%" height="100%">
        <Defs>
          <RadialGradient id="dawn" cx="16%" cy="10%" rx="86%" ry="37%">
            <Stop offset="0" stopColor={theme.accent} stopOpacity={theme.isDark ? 0.1 : 0.065} />
            <Stop offset="1" stopColor={theme.accent} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="haze" cx="90%" cy="79%" rx="95%" ry="47%">
            <Stop offset="0" stopColor={theme.ambient} stopOpacity={0.08} />
            <Stop offset="1" stopColor={theme.ambient} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#dawn)" />
        <Rect width="100%" height="100%" fill="url(#haze)" />
      </Svg>
    </View>
  );
}
