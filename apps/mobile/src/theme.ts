import React, { createContext, useContext, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';

export type ThemePreference = 'system' | 'dark' | 'light';
export type ResolvedTheme = 'dark' | 'light';

export interface LiquidTheme {
  mode: ResolvedTheme;
  isDark: boolean;
  blurTint: 'systemChromeMaterialDark' | 'systemChromeMaterialLight';
  blurIntensity: number;
  sheetBlurIntensity: number;
  // Obsidian / Paper backdrop
  backdropGradient: readonly [string, string, string];
  topSheen: string;
  // Architectural surfaces
  glassFill: string;
  glassFillStrong: string;
  glassFillSubtle: string;
  glassBorder: string;
  glassBorderStrong: string;
  glassBorderSubtle: string;
  glassHighlight: string;
  sheetBackdrop: string;
  sheetFill: string;
  inputFill: string;
  separator: string;
  // Brand & semantic accents
  accent: string;
  accentSoft: string;
  accentText: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  // Typography
  text: string;
  textSecondary: string;
  textTertiary: string;
  // Shadow
  shadowColor: string;
}

export const darkTheme: LiquidTheme = {
  mode: 'dark',
  isDark: true,
  blurTint: 'systemChromeMaterialDark',
  blurIntensity: 36,
  sheetBlurIntensity: 56,
  backdropGradient: ['#08080A', '#0A0A0D', '#0D0D10'] as const,
  topSheen: 'rgba(255, 255, 255, 0.03)',
  glassFill: '#131317',
  glassFillStrong: '#1B1B20',
  glassFillSubtle: 'rgba(255, 255, 255, 0.05)',
  glassBorder: 'rgba(255, 255, 255, 0.10)',
  glassBorderStrong: 'rgba(255, 255, 255, 0.22)',
  glassBorderSubtle: 'rgba(255, 255, 255, 0.07)',
  glassHighlight: 'rgba(255, 255, 255, 0.07)',
  sheetBackdrop: 'rgba(0, 0, 0, 0.68)',
  sheetFill: '#131317',
  inputFill: '#1B1B20',
  separator: 'rgba(255, 255, 255, 0.09)',
  accent: '#ECECEE',
  accentSoft: 'rgba(255, 255, 255, 0.12)',
  accentText: '#08080A',
  success: '#0aac23',
  successSoft: 'rgba(10, 172, 35, 0.16)',
  warning: '#fbb315',
  warningSoft: 'rgba(251, 179, 21, 0.16)',
  danger: '#dc3c3d',
  dangerSoft: 'rgba(220, 60, 61, 0.16)',
  text: '#ECECEE',
  textSecondary: '#A8A8B0',
  textTertiary: '#787880',
  shadowColor: '#000000',
};

export const lightTheme: LiquidTheme = {
  mode: 'light',
  isDark: false,
  blurTint: 'systemChromeMaterialLight',
  blurIntensity: 55,
  sheetBlurIntensity: 72,
  backdropGradient: ['#F5F5F7', '#F5F5F7', '#EFEFF2'] as const,
  topSheen: 'rgba(0, 0, 0, 0.015)',
  glassFill: '#FFFFFF',
  glassFillStrong: '#FFFFFF',
  glassFillSubtle: 'rgba(0, 0, 0, 0.04)',
  glassBorder: 'rgba(0, 0, 0, 0.08)',
  glassBorderStrong: 'rgba(0, 0, 0, 0.16)',
  glassBorderSubtle: 'rgba(0, 0, 0, 0.05)',
  glassHighlight: 'rgba(255, 255, 255, 0.90)',
  sheetBackdrop: 'rgba(0, 0, 0, 0.34)',
  sheetFill: '#FFFFFF',
  inputFill: '#F2F2F5',
  separator: 'rgba(0, 0, 0, 0.08)',
  accent: '#111114',
  accentSoft: 'rgba(0, 0, 0, 0.08)',
  accentText: '#FFFFFF',
  success: '#0aac23',
  successSoft: 'rgba(10, 172, 35, 0.14)',
  warning: '#fbb315',
  warningSoft: 'rgba(251, 179, 21, 0.16)',
  danger: '#dc3c3d',
  dangerSoft: 'rgba(220, 60, 61, 0.14)',
  text: '#111114',
  textSecondary: '#52525B',
  textTertiary: '#8E8E98',
  shadowColor: '#000000',
};

interface ThemeContextValue {
  preference: ThemePreference;
  setPreference: (pref: ThemePreference) => void;
  toggleTheme: () => void;
  theme: LiquidTheme;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [preference, setPreference] = useState<ThemePreference>('dark');

  const resolved: ResolvedTheme =
    preference === 'system'
      ? systemScheme === 'light'
        ? 'light'
        : 'dark'
      : preference;

  const value = useMemo<ThemeContextValue>(
    () => ({
      preference,
      setPreference,
      toggleTheme: () => {
        setPreference((prev) => {
          const current =
            prev === 'system'
              ? systemScheme === 'light'
                ? 'light'
                : 'dark'
              : prev;
          return current === 'dark' ? 'light' : 'dark';
        });
      },
      theme: resolved === 'light' ? lightTheme : darkTheme,
    }),
    [preference, resolved, systemScheme]
  );

  return React.createElement(ThemeContext.Provider, { value }, children);
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return ctx;
}
