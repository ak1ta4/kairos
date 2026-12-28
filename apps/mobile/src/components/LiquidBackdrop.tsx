import React from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, LinearGradient as SvgGradient, Path, Stop } from 'react-native-svg';
import { useTheme } from '../theme';

export function LiquidBackdrop() {
  const { theme } = useTheme();

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient
        colors={theme.backdropGradient}
        start={{ x: 0.15, y: 0 }}
        end={{ x: 0.85, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <Svg
        width="100%"
        height="100%"
        viewBox="0 0 390 844"
        preserveAspectRatio="xMidYMid slice"
        style={StyleSheet.absoluteFill}
      >
        <Defs>
          <SvgGradient id="silk1" x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor={theme.waveHighlight} stopOpacity="1" />
            <Stop offset="100%" stopColor={theme.wavePrimary} stopOpacity="0.2" />
          </SvgGradient>
          <SvgGradient id="silk2" x1="100%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor={theme.wavePrimary} stopOpacity="0.9" />
            <Stop offset="100%" stopColor={theme.waveSecondary} stopOpacity="0.1" />
          </SvgGradient>
        </Defs>

        {/* Upper sweeping silk ribbon */}
        <Path
          d="M -40 160 C 60 70, 210 240, 320 130 C 370 80, 410 110, 440 90 L 440 310 C 340 390, 210 240, 90 340 C 30 390, -20 350, -40 330 Z"
          fill="url(#silk1)"
        />

        {/* Lower luminous cobalt wave */}
        <Path
          d="M -40 520 C 80 430, 180 610, 310 500 C 365 455, 410 490, 440 470 L 440 880 L -40 880 Z"
          fill="url(#silk2)"
        />

        {/* Subtle diagonal sheen curve */}
        <Path
          d="M -20 680 C 110 610, 240 730, 420 620 L 420 710 C 250 810, 110 690, -20 770 Z"
          fill={theme.waveHighlight}
        />
      </Svg>
    </View>
  );
}
