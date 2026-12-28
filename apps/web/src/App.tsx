import { useEffect, useState, type ComponentType } from 'react';
import {
  Bell,
  Bot,
  LogOut,
  Orbit,
  Power,
  Settings,
  Sparkles,
} from 'lucide-react';
import type { UserPublic } from '@kairos/shared';
import { api, setUnauthorizedHandler } from './lib/api';
import { LoginScreen } from './components/LoginScreen';
import { DashboardView } from './components/DashboardView';
import { RemindersView } from './components/RemindersView';
import { AiAssistantView } from './components/AiAssistantView';
import { ControlView } from './components/ControlView';
import { SettingsView } from './components/SettingsView';

type TabId = 'dashboard' | 'reminders' | 'ai' | 'control' | 'settings';

interface NavItem {
  id: TabId;
  label: string;
  shortLabel: string;
  icon: ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Espiral', shortLabel: 'Espiral', icon: Orbit },
  { id: 'reminders', label: 'Recordatorios', shortLabel: 'Avisos', icon: Bell },
  { id: 'ai', label: 'Asistente IA', shortLabel: 'IA', icon: Bot },
  { id: 'control', label: 'Control PC', shortLabel: 'Control', icon: Power, adminOnly: true },
  { id: 'settings', label: 'Ajustes', shortLabel: 'Ajustes', icon: Settings },
];

export function App() {
  const [user, setUser] = useState<UserPublic | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
    });

    api
      .me()
      .then((u) => setUser(u))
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

  if (checkingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#090d16] text-sm text-slate-400">
        Cargando Kairos...
      </div>
    );
  }

  if (!user) {
    return <LoginScreen onSuccess={(u) => setUser(u)} />;
  }

  const visibleNav = NAV_ITEMS.filter((item) => !item.adminOnly || user.role === 'admin');
  const currentTab: TabId =
    activeTab === 'control' && user.role !== 'admin' ? 'dashboard' : activeTab;

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-slate-800/80 bg-[#0b101d]/95 p-5 lg:flex">
        <div className="flex items-center gap-3 px-2">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <div className="text-base font-bold tracking-tight text-white">Kairos</div>
            <div className="text-[11px] text-slate-500">Homelab Personal</div>
          </div>
        </div>

        <nav className="mt-8 flex-1 space-y-1.5">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = currentTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                  active
                    ? 'bg-emerald-500/15 text-emerald-300 shadow-sm'
                    : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-800/80 pt-4">
          <div className="mb-3 flex items-center justify-between px-2">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-white">{user.username}</div>
              <div className="text-[11px] uppercase tracking-wider text-slate-500">{user.role}</div>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-rose-400"
              title="Cerrar sesión"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="min-h-screen pb-24 lg:pb-10 lg:pl-64">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
          {currentTab === 'dashboard' && <DashboardView />}
          {currentTab === 'reminders' && <RemindersView />}
          {currentTab === 'ai' && <AiAssistantView />}
          {currentTab === 'control' && user.role === 'admin' && <ControlView />}
          {currentTab === 'settings' && (
            <SettingsView user={user} onUserUpdated={(updated) => setUser(updated)} />
          )}
        </div>
      </main>

      {/* Mobile Bottom Nav */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-slate-800/90 bg-[#0b101d]/95 px-2 py-2 backdrop-blur-md lg:hidden">
        {visibleNav.map((item) => {
          const Icon = item.icon;
          const active = currentTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-medium transition ${
                active ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export default App;
