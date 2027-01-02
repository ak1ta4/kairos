import AsyncStorage from '@react-native-async-storage/async-storage';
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
  topFade: readonly [string, string, string];
  ambient: string;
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
  topFade: fade('#26262B'),
  ambient: '#6892C4',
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
  gruvGreen: '#34C759',
  gruvRed: '#FF453A',
  gruvAqua: '#8EC07C',
  success: '#34C759',
  successSoft: 'rgba(52, 199, 89, 0.16)',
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
  topFade: fade('#F5F5F7'),
  ambient: '#587EAE',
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
  accentText: '#14110F',
  gruvYellow: '#D79921',
  gruvGreen: '#248A3D',
  gruvRed: '#D70015',
  gruvAqua: '#427B58',
  success: '#248A3D',
  successSoft: 'rgba(36, 138, 61, 0.14)',
  warning: '#D79921',
  warningSoft: 'rgba(215, 153, 33, 0.16)',
  danger: '#CC241D',
  dangerSoft: 'rgba(204, 36, 29, 0.14)',
  text: '#111114',
  textSecondary: '#52525B',
  textTertiary: '#8E8E98',
  shadowColor: '#000000',
};

function fade(base: string): LiquidTheme['topFade'] {
  return [base, base + 'E0', base + '00'];
}

export const palettes = [
  { id: 'classic', name: 'Clásico', dark: darkTheme, light: lightTheme },
  {
    id: 'avalon',
    name: 'Avalon',
    dark: {
      ...tint(
        darkTheme,
        ['#0D1320', '#090D17', '#05080F'],
        '#D9B266',
        '#3A5E96',
        '#111827',
        '#F2F0EA',
        '#0E1014'
      ),
      glassBorder: 'rgba(217, 178, 102, 0.14)',
      glassBorderStrong: 'rgba(217, 178, 102, 0.28)',
      glassBorderSubtle: 'rgba(255, 255, 255, 0.06)',
      glassHighlight: 'rgba(242, 224, 180, 0.08)',
      separator: 'rgba(255, 255, 255, 0.08)',
      textSecondary: '#9EA8BA',
      textTertiary: '#6A758A',
      sheetBackdrop: 'rgba(2, 4, 10, 0.76)',
    },
    light: tint(
      lightTheme,
      ['#F5F2EB', '#EFECE3', '#E7E2D6'],
      '#8B6520',
      '#466D9E',
      '#FFFEFA',
      '#171511',
      '#FFFFFF'
    ),
  },
  {
    id: 'mist',
    name: 'Niebla',
    dark: tint(
      darkTheme,
      ['#172929', '#122020', '#0F1A1A'],
      '#64CFC0',
      '#74AFC8',
      '#192B2B',
      '#ECF5F4'
    ),
    light: tint(
      lightTheme,
      ['#F2F6F5', '#EDF3F2', '#E5EEEC'],
      '#0E7A6E',
      '#568AA0',
      '#FAFFFE',
      '#101A19'
    ),
  },
  {
    id: 'ember',
    name: 'Brasa',
    dark: tint(
      darkTheme,
      ['#281E24', '#20171C', '#1A1317'],
      '#EC8A6B',
      '#6A80B8',
      '#35252D',
      '#FFF2EF'
    ),
    light: tint(
      lightTheme,
      ['#F9F5F2', '#F5EFEA', '#EFE7E1'],
      '#B54C2E',
      '#5C74A8',
      '#FFFDFB',
      '#1B1413'
    ),
  },
] as const;
type PaletteId = (typeof palettes)[number]['id'];

function tint(
  base: LiquidTheme,
  backdropGradient: LiquidTheme['backdropGradient'],
  accent: string,
  ambient: string,
  surface: string,
  text: string,
  accentText = base.isDark ? '#10131A' : '#FFFFFF'
): LiquidTheme {
  return {
    ...base,
    backdropGradient,
    topFade: fade(backdropGradient[0]),
    ambient,
    text,
    glassFill: surface + (base.isDark ? 'C9' : 'E6'),
    glassFillStrong: surface + 'EE',
    sheetFill: surface,
    inputFill: base.isDark ? backdropGradient[1] : backdropGradient[2],
    accent,
    accentMuted: accent + 'CC',
    accentSoft: accent + '24',
    accentBorder: accent + '65',
    accentText,
  };
}

interface ThemeContextValue {
  palette: PaletteId;
  setPalette: (id: PaletteId) => void;
  preference: ThemePreference;
  setPreference: (pref: ThemePreference) => void;
  toggleTheme: () => void;
  theme: LiquidTheme;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [preference, changeMode] = useState<ThemePreference>('dark');
  const [palette, changePalette] = useState<PaletteId>('classic');
  const [ready, setReady] = useState(false);
  React.useEffect(() => {
    AsyncStorage.multiGet(['themePaletteId', 'themePreference'])
      .then(([[, id], [, mode]]) => {
        changePalette(palettes.find((p) => p.id === id)?.id ?? 'classic');
        if (mode === 'dark' || mode === 'light' || mode === 'system') changeMode(mode);
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  const resolved: ResolvedTheme =
    preference === 'system' ? (systemScheme === 'light' ? 'light' : 'dark') : preference;

  const value = useMemo<ThemeContextValue>(() => {
    const setPreference = (mode: ThemePreference) => {
      changeMode(mode);
      AsyncStorage.setItem('themePreference', mode).catch(() => {});
    };
    return {
      preference,
      setPreference,
      palette,
      setPalette(id) {
        changePalette(id);
        AsyncStorage.setItem('themePaletteId', id).catch(() => {});
      },
      toggleTheme: () => setPreference(resolved === 'dark' ? 'light' : 'dark'),
      theme: (palettes.find((p) => p.id === palette) ?? palettes[0])[resolved],
    };
  }, [preference, resolved, palette]);

  if (!ready) return null;
  return React.createElement(ThemeContext.Provider, { value }, children);
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return ctx;
}
