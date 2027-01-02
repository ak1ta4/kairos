import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { api, ApiError, getStoredToken } from './src/lib/api';
import { clearWidgetSnapshot, saveWidgetSnapshot } from './src/lib/widget';
import { ThemeProvider, useTheme } from './src/theme';
import { LiquidBackdrop } from './src/components/LiquidBackdrop';
import { GlassIconButton } from './src/components/Glass';
import {
  LiquidTabBar,
  type LiquidDockTab,
} from './src/components/LiquidTabBar';
import type { UserPublic } from './src/types';
import { LoginScreen } from './src/screens/LoginScreen';
import { SubscriptionsScreen } from './src/screens/SubscriptionsScreen';
import { RemindersScreen } from './src/screens/RemindersScreen';
import { AiScreen } from './src/screens/AiScreen';
import { ControlScreen } from './src/screens/ControlScreen';
import { DevicesScreen } from './src/screens/DevicesScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';

type TabKey = 'control' | 'devices' | 'subscriptions' | 'reminders' | 'ai' | 'settings';

function defaultTabForUser(u: UserPublic): TabKey {
  return u.role === 'admin' ? 'control' : 'subscriptions';
}

// Only read-only navigation links are accepted; unknown routes are ignored.
function parseDeepLinkTab(url: string | null | undefined): TabKey | null {
  if (!url) return null;
  const match = /^kairos:\/\/(?:([^/?#]*))?([^?#]*)/i.exec(url.trim());
  if (!match) return null;
  const host = (match[1] ?? '').toLowerCase();
  const path = (match[2] ?? '').replace(/^\/+|\/+$/g, '').toLowerCase();
  if (host === 'avisos' && path === '') return 'reminders';
  if (host === '' && path === 'avisos') return 'reminders';
  return null;
}

function KairosShell() {
  const { theme, toggleTheme } = useTheme();
  const insets = useSafeAreaInsets();
  const [user, setUser] = useState<UserPublic | null>(null);
  const [booting, setBooting] = useState(true);
  const [activeTab, setActiveTab] = useState<TabKey>('subscriptions');
  const [quickAddSignal, setQuickAddSignal] = useState(0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [pendingDeepLinkTab, setPendingDeepLinkTab] = useState<TabKey | null>(null);
  const initialLinkCheckedRef = useRef(false);
  const offlineBootstrap = useRef(false);
  const widgetRefreshRef = useRef<((manual?: boolean, force?: boolean) => Promise<void>) | null>(null);

  // Smooth 160ms Reanimated fade on tab content change
  const screenOpacity = useSharedValue(1);
  const screenAnimStyle = useAnimatedStyle(() => ({
    opacity: screenOpacity.value,
  }));

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      try {
        const token = await getStoredToken();
        if (token) {
          const me = await api.getMe();
          if (mounted) {
            setUser(me);
            setActiveTab(defaultTabForUser(me));
          }
        }
      } catch (error) {
        // A background intent can launch the app while the server is unreachable.
        offlineBootstrap.current = !(error instanceof ApiError && [401, 403].includes(error.status));
      } finally {
        if (mounted) setBooting(false);
      }
    }
    // A background AppIntent can start the host before the Keychain is readable.
    // Wait for foreground access instead of treating that as a logout.
    const foreground = AppState.currentState === 'background'
      ? AppState.addEventListener('change', state => {
          if (state !== 'active') return;
          foreground?.remove();
          void bootstrap();
        })
      : null;
    if (!foreground) void bootstrap();
    return () => {
      foreground?.remove();
      mounted = false;
    };
  }, []);

  // Deep links: read the launch URL once and react to new URLs while warm.
  // Returning to the app without a new link never re-applies the launch URL.
  useEffect(() => {
    const queueDeepLink = (url: string | null | undefined) => {
      const target = parseDeepLinkTab(url);
      if (target) setPendingDeepLinkTab(target);
    };

    if (!initialLinkCheckedRef.current) {
      initialLinkCheckedRef.current = true;
      void Linking.getInitialURL().then(queueDeepLink).catch(() => {});
    }

    const subscription = Linking.addEventListener('url', ({ url }) => {
      queueDeepLink(url);
    });
    return () => {
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!pendingDeepLinkTab || booting || !user) return;
    const target = pendingDeepLinkTab;
    setPendingDeepLinkTab(null);
    if (target === 'reminders' && user.role !== 'admin') return;
    if (activeTab === target) return;
    screenOpacity.value = 0.72;
    setActiveTab(target);
    if (user.role === 'admin') widgetRefreshRef.current?.();
    screenOpacity.value = withTiming(1, {
      duration: 160,
      easing: Easing.out(Easing.cubic),
    });
  }, [pendingDeepLinkTab, booting, user, activeTab, screenOpacity]);

  // WidgetKit only receives sanitized snapshots from GET /api/feed/widget.
  // Non-admin accounts and logged-out sessions clear the shared snapshot.
  useEffect(() => {
    if (booting) return;
    if (user) offlineBootstrap.current = false;
    if (!user && offlineBootstrap.current) return;
    if (!user || user.role !== 'admin') {
      widgetRefreshRef.current = null;
      void clearWidgetSnapshot();
      return;
    }

    let active = true;
    let lastRefreshAt = 0;
    let generation = 0;

    const refresh = async (force: boolean, manual = false) => {
      const now = Date.now();
      if (!force && now - lastRefreshAt < 15_000) return;
      lastRefreshAt = now;
      const request = ++generation;
      try {
        const snapshot = await api.getWidgetSnapshot();
        if (!active || request !== generation) return;
        const result = await saveWidgetSnapshot(snapshot);
        if (active && manual) Alert.alert('Widgets', result);
      } catch (err) {
        if (!active || request !== generation) return;
        if (manual) {
          Alert.alert('Widgets', err instanceof ApiError && err.status
            ? `El servidor rechazó la petición del widget (HTTP ${err.status}).`
            : 'No se pudieron obtener los datos del widget. Comprueba la conexión al servidor.');
        }
        // Offline or transient API errors keep the last valid snapshot, but an
        // expired session or revoked admin role must not leave shared data.
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          await clearWidgetSnapshot();
        }
      }
    };

    widgetRefreshRef.current = (manual = false, force = false) => refresh(manual || force, manual);
    void refresh(true);

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh(false);
    });

    return () => {
      active = false;
      widgetRefreshRef.current = null;
      subscription.remove();
    };
  }, [booting, user?.id, user?.role]);

  if (booting) {
    return (
      <View style={styles.root}>
        <LiquidBackdrop />
        <StatusBar style={theme.isDark ? 'light' : 'dark'} />
        <View style={styles.bootCenter}>
          <ActivityIndicator color={theme.accent} size="large" />
        </View>
      </View>
    );
  }

  if (!user) {
    return (
      <View style={styles.root}>
        <LiquidBackdrop />
        <StatusBar style={theme.isDark ? 'light' : 'dark'} />
        <LoginScreen
          onLoggedIn={(u) => {
            setUser(u);
            setActiveTab(defaultTabForUser(u));
          }}
        />
      </View>
    );
  }

  const dockTabs: LiquidDockTab[] =
    user.role === 'admin'
      ? [
          {
            key: 'control',
            label: 'Homelab',
            icon: 'hardware-chip-outline',
            activeIcon: 'hardware-chip',
          },
          {
            key: 'devices',
            label: 'Equipos',
            icon: 'laptop-outline',
            activeIcon: 'laptop',
          },
          {
            key: 'subscriptions',
            label: 'Pagos',
            icon: 'calendar-outline',
            activeIcon: 'calendar',
          },
          {
            key: 'reminders',
            label: 'Avisos',
            icon: 'checkmark-circle-outline',
            activeIcon: 'checkmark-circle',
          },
        ]
      : [
          {
            key: 'subscriptions',
            label: 'Pagos',
            icon: 'calendar-outline',
            activeIcon: 'calendar',
          },
        ];

  const isAdminOnlyTab =
    activeTab === 'control' || activeTab === 'devices' || activeTab === 'reminders';
  const currentTab: TabKey =
    isAdminOnlyTab && user.role !== 'admin' ? 'subscriptions' : activeTab;

  const selectTab = (tab: TabKey) => {
    if (tab === currentTab) return;
    screenOpacity.value = 0.72;
    setActiveTab(tab);
    if (user.role === 'admin') widgetRefreshRef.current?.();
    screenOpacity.value = withTiming(1, {
      duration: 160,
      easing: Easing.out(Easing.cubic),
    });
  };

  const handleQuickAdd = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    if (currentTab !== 'subscriptions' && currentTab !== 'reminders') {
      selectTab('subscriptions');
    }
    setQuickAddSignal((n) => n + 1);
  };

  const contentTopInset = insets.top + 64;
  const topFadeHeight = insets.top + 68;
  const bottomChromeHeight = Math.max(insets.bottom, 10) + 78;
  const topFadeColors: readonly [string, string, string] = theme.isDark
    ? ['#26262B', 'rgba(38,38,43,0.88)', 'rgba(38,38,43,0)']
    : ['#F5F5F7', 'rgba(245,245,247,0.88)', 'rgba(245,245,247,0)'];

  return (
    <View style={styles.root}>
      <LiquidBackdrop />
      <StatusBar style={theme.isDark ? 'light' : 'dark'} />

      {/* Main Screen Area fills entire screen from y=0 so content scrolls smoothly under top fade */}
      <Animated.View
        style={[
          styles.screenContainer,
          {
            paddingBottom: currentTab === 'ai' && !keyboardVisible ? bottomChromeHeight : 0,
          },
          screenAnimStyle,
        ]}
      >
        {currentTab === 'control' && user.role === 'admin' && (
          <ControlScreen
            topInset={contentTopInset}
            bottomInset={bottomChromeHeight}
          />
        )}
        {currentTab === 'devices' && user.role === 'admin' && (
          <DevicesScreen
            user={user}
            topInset={contentTopInset}
            bottomInset={bottomChromeHeight}
          />
        )}
        {currentTab === 'subscriptions' && (
          <SubscriptionsScreen
            quickAddSignal={quickAddSignal}
            topInset={contentTopInset}
            bottomInset={bottomChromeHeight}
          />
        )}
        {currentTab === 'reminders' && user.role === 'admin' && (
          <RemindersScreen
            userId={user.id}
            onChanged={() => { void widgetRefreshRef.current?.(false, true); }}
            quickAddSignal={quickAddSignal}
            topInset={contentTopInset}
            bottomInset={bottomChromeHeight}
          />
        )}
        {currentTab === 'ai' && (
          <AiScreen user={user} topInset={contentTopInset} />
        )}
        {currentTab === 'settings' && (
          <SettingsScreen
            onRefreshWidgets={async () => { await widgetRefreshRef.current?.(true); }}
            user={user}
            topInset={contentTopInset}
            bottomInset={bottomChromeHeight}
            onUserUpdated={(updated) => setUser(updated)}
            onLoggedOut={() => {
              void clearWidgetSnapshot();
              setUser(null);
              setActiveTab('subscriptions');
            }}
          />
        )}
      </Animated.View>

      {/* Smooth Top Fade Gradient under Floating Top Bar */}
      <LinearGradient
        pointerEvents="none"
        colors={topFadeColors}
        locations={[0, 0.58, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={[styles.topFade, { height: topFadeHeight }]}
      />

      {/* Floating Top Bar */}
      <View
        pointerEvents="box-none"
        style={[styles.topBar, { top: insets.top + 8 }]}
      >
        <GlassIconButton
          icon={currentTab === 'settings' ? 'chevron-back' : 'settings-outline'}
          active={currentTab === 'settings'}
          onPress={() =>
            selectTab(
              currentTab === 'settings' ? defaultTabForUser(user) : 'settings'
            )
          }
          accessibilityLabel="Ajustes"
        />

        <View
          style={[
            styles.topCapsule,
            {
              backgroundColor: theme.glassFill,
              borderColor: theme.glassBorder,
              shadowColor: theme.shadowColor,
              shadowOpacity: theme.isDark ? 0.34 : 0.08,
            },
          ]}
        >
          <Pressable
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              toggleTheme();
            }}
            accessibilityLabel="Cambiar tema"
            style={({ pressed }) => [
              styles.capsuleBtn,
              pressed && { opacity: 0.72, transform: [{ scale: 0.94 }] },
            ]}
          >
            <Ionicons
              name={theme.isDark ? 'sunny-outline' : 'moon-outline'}
              size={19}
              color={theme.text}
            />
          </Pressable>
          <View
            style={[styles.capsuleDivider, { backgroundColor: theme.separator }]}
          />
          <Pressable
            onPress={handleQuickAdd}
            accessibilityLabel="Añadir rápido"
            style={({ pressed }) => [
              styles.capsuleBtn,
              pressed && { opacity: 0.72, transform: [{ scale: 0.94 }] },
            ]}
          >
            <Ionicons name="add" size={22} color={theme.accent} />
          </Pressable>
        </View>
      </View>

      {/* Liquid Glass Sliding Droplet Bottom Tab Bar + Detached Circular IA Button */}
      {!keyboardVisible && (
        <LiquidTabBar
          tabs={dockTabs}
          activeTab={currentTab}
          onSelectTab={(key) => selectTab(key)}
          onSelectAi={() => selectTab('ai')}
          aiActive={currentTab === 'ai'}
          bottomOffset={Math.max(insets.bottom, 8) + 8}
        />
      )}
    </View>
  );
}

export default function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <KairosShell />
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  bootCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  screenContainer: {
    flex: 1,
  },
  topFade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 15,
  },
  topBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 20,
  },
  topCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    borderRadius: 999,
    borderWidth: 1,
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 8 },
    shadowRadius: 16,
    elevation: 6,
  },
  capsuleBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  capsuleDivider: {
    width: 1,
    height: 20,
  },
});
