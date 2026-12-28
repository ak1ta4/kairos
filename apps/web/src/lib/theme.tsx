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
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
    return 'light';
  }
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
        meta.setAttribute('content', theme === 'dark' ? '#060c1a' : '#dcebff');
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
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden transition-colors duration-300"
      style={{
        background: isDark
          ? 'radial-gradient(120% 80% at 50% 0%, #102454 0%, #091533 48%, #050a17 100%)'
          : 'radial-gradient(120% 80% at 50% 0%, #eef6ff 0%, #d4e8ff 52%, #b7d7fb 100%)',
      }}
    >
      <svg
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full"
      >
        <defs>
          <linearGradient id="waveFar" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={isDark ? '#1a3a7a' : '#a8ceff'} stopOpacity={isDark ? 0.55 : 0.65} />
            <stop offset="100%" stopColor={isDark ? '#091636' : '#d6e9ff'} stopOpacity={isDark ? 0.1 : 0.2} />
          </linearGradient>
          <linearGradient id="waveMid" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={isDark ? '#1e4ea8' : '#7ab4ff'} stopOpacity={isDark ? 0.45 : 0.55} />
            <stop offset="100%" stopColor={isDark ? '#0b1c47' : '#a6cfff'} stopOpacity={isDark ? 0.2 : 0.25} />
          </linearGradient>
          <linearGradient id="waveNear" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={isDark ? '#0f2d6e' : '#5aa0f8'} stopOpacity={isDark ? 0.6 : 0.4} />
            <stop offset="100%" stopColor={isDark ? '#050b1a' : '#8ec0fc'} stopOpacity={isDark ? 0.9 : 0.5} />
          </linearGradient>
          <radialGradient id="topGlow" cx="50%" cy="8%" r="55%">
            <stop offset="0%" stopColor={isDark ? '#3b82f6' : '#ffffff'} stopOpacity={isDark ? 0.28 : 0.85} />
            <stop offset="100%" stopColor={isDark ? '#060c1a' : '#dcebff'} stopOpacity="0" />
          </radialGradient>
        </defs>

        <rect width="1440" height="900" fill="url(#topGlow)" />

        {/* Far serene mountain wave */}
        <path
          d="M0 440 C 260 350, 480 480, 760 400 C 1020 325, 1240 390, 1440 340 L 1440 900 L 0 900 Z"
          fill="url(#waveFar)"
        />

        {/* Mid sapphire wave */}
        <path
          d="M0 560 C 240 490, 490 610, 800 520 C 1080 440, 1270 540, 1440 490 L 1440 900 L 0 900 Z"
          fill="url(#waveMid)"
        />

        {/* Foreground deep cobalt wave */}
        <path
          d="M0 690 C 310 610, 590 730, 920 650 C 1160 590, 1320 660, 1440 630 L 1440 900 L 0 900 Z"
          fill="url(#waveNear)"
        />
      </svg>
    </div>
  );
}
