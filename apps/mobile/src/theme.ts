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
  // Brand & semantic accents (Gruvbox Orange)
  accent: string;
  accentMuted: string;
  accentSoft: string;
  accentBorder: string;
  accentText: string;
  gruvYellow: string;
  gruvGreen: string;
  gruvRed: string;
  gruvAqua: string;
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
  backdropGradient: ['#26262B', '#17171B', '#0E0E11'] as const,
  topSheen: 'rgba(254, 128, 25, 0.06)',
  glassFill: 'rgba(30, 30, 36, 0.78)',
  glassFillStrong: 'rgba(36, 36, 44, 0.88)',
  glassFillSubtle: 'rgba(255, 255, 255, 0.05)',
  glassBorder: 'rgba(255, 255, 255, 0.10)',
  glassBorderStrong: 'rgba(255, 255, 255, 0.22)',
  glassBorderSubtle: 'rgba(255, 255, 255, 0.07)',
  glassHighlight: 'rgba(255, 255, 255, 0.07)',
  sheetBackdrop: 'rgba(0, 0, 0, 0.68)',
  sheetFill: '#1A1A20',
  inputFill: 'rgba(38, 38, 46, 0.85)',
  separator: 'rgba(255, 255, 255, 0.09)',
  accent: '#FE8019',
  accentMuted: '#D65D0E',
  accentSoft: 'rgba(254, 128, 25, 0.16)',
  accentBorder: 'rgba(254, 128, 25, 0.40)',
  accentText: '#14110F',
  gruvYellow: '#FABD2F',
  gruvGreen: '#B8BB26',
  gruvRed: '#FB4934',
  gruvAqua: '#8EC07C',
  success: '#B8BB26',
  successSoft: 'rgba(184, 187, 38, 0.16)',
  warning: '#FABD2F',
  warningSoft: 'rgba(250, 189, 47, 0.16)',
  danger: '#FB4934',
  dangerSoft: 'rgba(251, 73, 52, 0.16)',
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
  topSheen: 'rgba(214, 93, 14, 0.03)',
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
  accent: '#D65D0E',
  accentMuted: '#AF3A03',
  accentSoft: 'rgba(214, 93, 14, 0.12)',
  accentBorder: 'rgba(214, 93, 14, 0.35)',
  accentText: '#FFFFFF',
  gruvYellow: '#D79921',
  gruvGreen: '#79740E',
  gruvRed: '#CC241D',
  gruvAqua: '#427B58',
  success: '#79740E',
  successSoft: 'rgba(121, 116, 14, 0.14)',
  warning: '#D79921',
  warningSoft: 'rgba(215, 153, 33, 0.16)',
  danger: '#CC241D',
  dangerSoft: 'rgba(204, 36, 29, 0.14)',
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
