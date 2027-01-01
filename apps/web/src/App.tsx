import { useEffect, useState, type ComponentType } from 'react';
import {
  Bell,
  Bot,
  CalendarDays,
  Laptop,
  LogOut,
  Moon,
  Plus,
  Power,
  RefreshCw,
  Settings,
  Sun,
} from 'lucide-react';
import type { UserPublic } from '@kairos/shared';
import { api, setUnauthorizedHandler } from './lib/api';
import { AtmosphericBackdrop, ThemeProvider, useTheme } from './lib/theme';
import { LoginScreen } from './components/LoginScreen';
import { DashboardView } from './components/DashboardView';
import { RemindersView } from './components/RemindersView';
import { AiAssistantView } from './components/AiAssistantView';
import { ControlView } from './components/ControlView';
import { DevicesView } from './components/DevicesView';
import { SettingsView } from './components/SettingsView';

type TabId = 'control' | 'devices' | 'dashboard' | 'reminders' | 'ai' | 'settings';

interface NavItem {
  id: TabId;
  label: string;
  shortLabel: string;
  title: string;
  icon: ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'control', label: 'Homelab', shortLabel: 'Homelab', title: 'Homelab', icon: Power, adminOnly: true },
  { id: 'devices', label: 'Dispositivos', shortLabel: 'Equipos', title: 'Dispositivos', icon: Laptop, adminOnly: true },
  { id: 'dashboard', label: 'Suscripciones', shortLabel: 'Pagos', title: 'Suscripciones', icon: CalendarDays },
  { id: 'reminders', label: 'Recordatorios', shortLabel: 'Avisos', title: 'Recordatorios', icon: Bell, adminOnly: true },
  { id: 'ai', label: 'Asistente IA', shortLabel: 'IA', title: 'Asistente IA', icon: Bot },
  { id: 'settings', label: 'Ajustes', shortLabel: 'Ajustes', title: 'Ajustes', icon: Settings },
];

function AppShell() {
  const { theme, toggleTheme } = useTheme();
  const [user, setUser] = useState<UserPublic | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [refreshTick, setRefreshTick] = useState(0);
  const [createSubTick, setCreateSubTick] = useState(0);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
    });

    api
      .me()
      .then((u) => {
        setUser(u);
        setActiveTab(u.role === 'admin' ? 'control' : 'dashboard');
      })
      .catch(() => setUser(null))
      .finally(() => setCheckingAuth(false));

    return () => setUnauthorizedHandler(null);
  }, []);

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setUser(null);
    setActiveTab('dashboard');
  }

  function handleQuickCreate() {
    setActiveTab('dashboard');
    setCreateSubTick((t) => t + 1);
  }

  if (checkingAuth) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center">
        <div className="glass-pill px-5 py-2.5 text-sm font-medium text-[var(--text-secondary)]">
          Cargando Kairos…
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginScreen
        onSuccess={(u) => {
          setUser(u);
          setActiveTab(u.role === 'admin' ? 'control' : 'dashboard');
        }}
      />
    );
  }

  const visibleNav = NAV_ITEMS.filter((item) => !item.adminOnly || user.role === 'admin');
  const isAdminOnlyTab = activeTab === 'control' || activeTab === 'devices' || activeTab === 'reminders';
  const currentTab: TabId = isAdminOnlyTab && user.role !== 'admin' ? 'dashboard' : activeTab;
  const activeMeta = visibleNav.find((n) => n.id === currentTab) ?? visibleNav[0];

  return (
    <div className="min-h-[100dvh] text-[var(--text-primary)]">
      {/* Desktop Floating Frosted Glass Left Icon Rail (TailDeck silhouette) */}
      <aside
        aria-label="Navegación principal"
        className="glass-pill fixed left-5 top-1/2 z-30 hidden -translate-y-1/2 flex-col items-center gap-2 p-2 lg:flex"
      >
        {visibleNav.map((item) => {
          const Icon = item.icon;
          const active = currentTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              title={item.label}
              aria-label={item.label}
              aria-current={active ? 'page' : undefined}
              className={`pressable flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
                active
                  ? 'bg-[var(--accent)] text-[var(--accent-ink)] shadow-[0_4px_14px_-2px_rgba(254,128,25,0.45)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--accent-soft)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="h-5 w-5" />
            </button>
          );
        })}

        <div className="my-1 h-px w-6 bg-[var(--divider)]" />

        <button
          type="button"
          onClick={() => void handleLogout()}
          title={`Cerrar sesión (${user.username})`}
          aria-label="Cerrar sesión"
          className="pressable flex h-11 w-11 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-rose-500/15 hover:text-rose-500 dark:hover:text-rose-400"
        >
          <LogOut className="h-[18px] w-[18px]" />
        </button>
      </aside>

      {/* Main Content */}
      <main className="min-h-[100dvh] pb-[calc(6.25rem+env(safe-area-inset-bottom,0px))] pt-[env(safe-area-inset-top,0px)] lg:pb-12 lg:pl-24">
        <div className="mx-auto max-w-6xl px-4 py-5 sm:px-6 lg:px-8">
          {/* Top Bar */}
          <header className="mb-6 flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <h1 className="truncate text-2xl font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-3xl">
                {activeMeta.title}
              </h1>
              {user.role === 'admin' && (
                <span className="glass-pill hidden items-center gap-1.5 px-3 py-1 font-mono text-[11px] font-medium text-[var(--text-secondary)] sm:inline-flex">
                  <span className="h-2 w-2 rounded-full bg-[var(--gruv-green)] shadow-[0_0_8px_rgba(184,187,38,0.55)]" />
                  LIVE · HOMELAB
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={toggleTheme}
                className="glass-icon-btn"
                title={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
                aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
              >
                {theme === 'dark' ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
              </button>

              <button
                type="button"
                onClick={() => setRefreshTick((t) => t + 1)}
                className="glass-icon-btn"
                title="Actualizar datos"
                aria-label="Actualizar datos"
              >
                <RefreshCw className="h-[18px] w-[18px]" />
              </button>

              <button
                type="button"
                onClick={handleQuickCreate}
                className="pressable inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                title="Nueva suscripción"
                aria-label="Nueva suscripción"
              >
                <Plus className="h-5 w-5" />
              </button>
            </div>
          </header>

          {currentTab === 'dashboard' && (
            <DashboardView refreshTick={refreshTick} createTrigger={createSubTick} />
          )}
          {currentTab === 'reminders' && user.role === 'admin' && (
            <RemindersView userId={user.id} refreshTick={refreshTick} />
          )}
          {currentTab === 'ai' && <AiAssistantView />}
          {currentTab === 'control' && user.role === 'admin' && (
            <ControlView refreshTick={refreshTick} />
          )}
          {currentTab === 'devices' && user.role === 'admin' && (
            <DevicesView user={user} refreshTick={refreshTick} />
          )}
          {currentTab === 'settings' && (
            <SettingsView
              user={user}
              onUserUpdated={(updated) => setUser(updated)}
              onLogout={() => void handleLogout()}
            />
          )}
        </div>
      </main>

      {/* Mobile Floating Frosted Glass Bottom Pill Bar */}
      <nav
        aria-label="Navegación móvil"
        className="fixed inset-x-0 bottom-0 z-30 flex justify-center px-4 pb-[max(12px,env(safe-area-inset-bottom,0px))] pt-2 lg:hidden"
      >
        <div className="glass-pill relative flex w-full max-w-md items-center p-1.5">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-1.5 left-1.5 top-1.5 rounded-full bg-[var(--accent)] shadow-[0_4px_14px_-2px_rgba(254,128,25,0.42)]"
            style={{
              width: `calc((100% - 12px) / ${visibleNav.length})`,
              transform: `translate3d(${Math.max(0, visibleNav.findIndex((item) => item.id === currentTab)) * 100}%, 0, 0)`,
              transition: 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          />
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = currentTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`pressable relative z-10 flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full px-1.5 py-1.5 text-[11px] font-medium transition-colors duration-200 ${
                  active ? 'text-[var(--accent-ink)]' : 'text-[var(--text-secondary)]'
                }`}
              >
                <Icon className="h-[18px] w-[18px]" />
                <span className="truncate">{item.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <AtmosphericBackdrop />
      <AppShell />
    </ThemeProvider>
  );
}

export default App;
