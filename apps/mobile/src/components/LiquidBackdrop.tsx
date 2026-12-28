import React from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '../theme';

export function LiquidBackdrop() {
  const { theme } = useTheme();

  const baseColor = theme.isDark ? '#08080A' : '#F5F5F7';
  const depthColors: readonly [string, string, string] = theme.isDark
    ? ['rgba(255,255,255,0.015)', 'rgba(255,255,255,0)', 'rgba(0,0,0,0)']
    : ['rgba(0,0,0,0.012)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0)'];

  return (
    <View
      style={[StyleSheet.absoluteFill, { backgroundColor: baseColor }]}
      pointerEvents="none"
    >
      <LinearGradient
        colors={depthColors}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}
