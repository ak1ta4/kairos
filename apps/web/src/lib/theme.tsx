import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export type ThemeMode = 'dark' | 'light';

interface ThemeContextValue {
  theme: ThemeMode;
  toggleTheme: () => void;
  setTheme: (mode: ThemeMode) => void;
}

const STORAGE_KEY = 'kairos-theme';

const ThemeContext = createContext<ThemeContextValue | null>(null);

function getInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (stored === 'light' || stored === 'dark') return stored;
  return 'dark';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(getInitialTheme);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.style.colorScheme = theme;
    window.localStorage.setItem(STORAGE_KEY, theme);

    const metas = document.querySelectorAll('meta[name="theme-color"]');
    metas.forEach((meta) => {
      if (!meta.hasAttribute('media')) {
        meta.setAttribute('content', theme === 'dark' ? '#26262B' : '#F5F5F7');
      }
    });
  }, [theme]);

  const setTheme = (mode: ThemeMode) => setThemeState(mode);
  const toggleTheme = () => setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used inside ThemeProvider');
  }
  return ctx;
}

export function AtmosphericBackdrop() {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 transition-colors duration-200"
      style={{
        background: isDark
          ? 'radial-gradient(85% 48% at 50% 0%, rgba(254, 128, 25, 0.05) 0%, transparent 65%), linear-gradient(180deg, #26262B 0%, #17171B 48%, #0E0E11 100%)'
          : 'radial-gradient(85% 45% at 50% 0%, rgba(214, 93, 14, 0.03) 0%, transparent 60%), linear-gradient(180deg, #F5F5F7 0%, #F5F5F7 70%, #EFEFF2 100%)',
      }}
    />
  );
}
