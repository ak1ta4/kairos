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
  // Backdrop gradient stops (cobalt/sapphire iOS 26 Liquid Glass)
  backdropGradient: readonly [string, string, string];
  wavePrimary: string;
  waveSecondary: string;
  waveHighlight: string;
  // Glass surfaces
  glassFill: string;
  glassFillStrong: string;
  glassFillSubtle: string;
  glassBorder: string;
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
  blurIntensity: 50,
  sheetBlurIntensity: 72,
  backdropGradient: ['#040A1A', '#0B1D4A', '#103482'] as const,
  wavePrimary: 'rgba(37, 117, 252, 0.24)',
  waveSecondary: 'rgba(10, 132, 255, 0.16)',
  waveHighlight: 'rgba(130, 195, 255, 0.12)',
  glassFill: 'rgba(22, 34, 62, 0.48)',
  glassFillStrong: 'rgba(16, 26, 52, 0.72)',
  glassFillSubtle: 'rgba(255, 255, 255, 0.08)',
  glassBorder: 'rgba(255, 255, 255, 0.20)',
  glassBorderSubtle: 'rgba(255, 255, 255, 0.11)',
  glassHighlight: 'rgba(255, 255, 255, 0.28)',
  sheetBackdrop: 'rgba(2, 6, 18, 0.62)',
  sheetFill: 'rgba(14, 24, 48, 0.84)',
  inputFill: 'rgba(8, 16, 36, 0.52)',
  separator: 'rgba(255, 255, 255, 0.12)',
  accent: '#0A84FF',
  accentSoft: 'rgba(10, 132, 255, 0.22)',
  accentText: '#FFFFFF',
  success: '#30D158',
  successSoft: 'rgba(48, 209, 88, 0.20)',
  warning: '#FF9F0A',
  warningSoft: 'rgba(255, 159, 10, 0.20)',
  danger: '#FF453A',
  dangerSoft: 'rgba(255, 69, 58, 0.20)',
  text: '#FFFFFF',
  textSecondary: 'rgba(235, 242, 255, 0.70)',
  textTertiary: 'rgba(235, 242, 255, 0.45)',
  shadowColor: '#000818',
};

export const lightTheme: LiquidTheme = {
  mode: 'light',
  isDark: false,
  blurTint: 'systemChromeMaterialLight',
  blurIntensity: 65,
  sheetBlurIntensity: 80,
  backdropGradient: ['#DCEBFF', '#A9CEFF', '#5E9BFF'] as const,
  wavePrimary: 'rgba(255, 255, 255, 0.44)',
  waveSecondary: 'rgba(120, 180, 255, 0.34)',
  waveHighlight: 'rgba(255, 255, 255, 0.62)',
  glassFill: 'rgba(255, 255, 255, 0.52)',
  glassFillStrong: 'rgba(255, 255, 255, 0.76)',
  glassFillSubtle: 'rgba(255, 255, 255, 0.36)',
  glassBorder: 'rgba(255, 255, 255, 0.78)',
  glassBorderSubtle: 'rgba(255, 255, 255, 0.52)',
  glassHighlight: 'rgba(255, 255, 255, 0.92)',
  sheetBackdrop: 'rgba(10, 22, 40, 0.34)',
  sheetFill: 'rgba(242, 248, 255, 0.86)',
  inputFill: 'rgba(255, 255, 255, 0.62)',
  separator: 'rgba(10, 22, 40, 0.10)',
  accent: '#007AFF',
  accentSoft: 'rgba(0, 122, 255, 0.16)',
  accentText: '#FFFFFF',
  success: '#28CD41',
  successSoft: 'rgba(40, 205, 65, 0.18)',
  warning: '#FF9500',
  warningSoft: 'rgba(255, 149, 0, 0.18)',
  danger: '#FF3B30',
  dangerSoft: 'rgba(255, 59, 48, 0.16)',
  text: '#0A1628',
  textSecondary: 'rgba(10, 22, 40, 0.65)',
  textTertiary: 'rgba(10, 22, 40, 0.44)',
  shadowColor: '#0A2A66',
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
  const [preference, setPreference] = useState<ThemePreference>('system');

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
