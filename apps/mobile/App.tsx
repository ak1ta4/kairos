import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { api, getStoredToken } from './src/lib/api';
import { ThemeProvider, useTheme } from './src/theme';
import { LiquidBackdrop } from './src/components/LiquidBackdrop';
import { GlassIconButton } from './src/components/Glass';
import type { UserPublic } from './src/types';
import { LoginScreen } from './src/screens/LoginScreen';
import { SubscriptionsScreen } from './src/screens/SubscriptionsScreen';
import { RemindersScreen } from './src/screens/RemindersScreen';
import { AiScreen } from './src/screens/AiScreen';
import { ControlScreen } from './src/screens/ControlScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';

type TabKey = 'subscriptions' | 'reminders' | 'control' | 'ai' | 'settings';

interface DockTab {
  key: 'subscriptions' | 'reminders' | 'control';
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
}

function KairosShell() {
  const { theme, toggleTheme } = useTheme();
  const insets = useSafeAreaInsets();
  const [user, setUser] = useState<UserPublic | null>(null);
  const [booting, setBooting] = useState(true);
  const [activeTab, setActiveTab] = useState<TabKey>('subscriptions');
  const [quickAddSignal, setQuickAddSignal] = useState(0);

  // Silky-smooth 180ms tab transition (opacity 0.82 -> 1, translateY 6 -> 0)
  const screenOpacity = useRef(new Animated.Value(1)).current;
  const screenTranslateY = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      try {
        const token = await getStoredToken();
        if (token) {
          const me = await api.getMe();
          if (mounted) setUser(me);
        }
      } catch {
        // invalid or expired session -> show login
      } finally {
        if (mounted) setBooting(false);
      }
    }
    bootstrap();
    return () => {
      mounted = false;
    };
  }, []);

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
            setActiveTab('subscriptions');
          }}
        />
      </View>
    );
  }

  const dockTabs: DockTab[] = [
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
    ...(user.role === 'admin'
      ? [
          {
            key: 'control' as const,
            label: 'Homelab',
            icon: 'hardware-chip-outline' as const,
            activeIcon: 'hardware-chip' as const,
          },
        ]
      : []),
  ];

  const currentTab: TabKey =
    activeTab === 'control' && user.role !== 'admin' ? 'subscriptions' : activeTab;

  const selectTab = (tab: TabKey) => {
    if (tab === currentTab) return;
    Haptics.selectionAsync().catch(() => {});
    screenOpacity.setValue(0.82);
    screenTranslateY.setValue(6);
    setActiveTab(tab);
    Animated.parallel([
      Animated.timing(screenOpacity, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(screenTranslateY, {
        toValue: 0,
        duration: 180,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  };

  const handleQuickAdd = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    if (currentTab !== 'subscriptions' && currentTab !== 'reminders') {
      selectTab('subscriptions');
    }
    setQuickAddSignal((n) => n + 1);
  };

  const topChromeHeight = insets.top + 60;
  const bottomChromeHeight = Math.max(insets.bottom, 10) + 78;

  return (
    <View style={styles.root}>
      <LiquidBackdrop />
      <StatusBar style={theme.isDark ? 'light' : 'dark'} />

      {/* Main Screen Area with smooth 180ms transition */}
      <Animated.View
        style={[
          styles.screenContainer,
          {
            paddingTop: topChromeHeight,
            paddingBottom: currentTab === 'ai' ? bottomChromeHeight : 0,
            opacity: screenOpacity,
            transform: [{ translateY: screenTranslateY }],
          },
        ]}
      >
        {currentTab === 'subscriptions' && (
          <SubscriptionsScreen
            quickAddSignal={quickAddSignal}
            bottomInset={bottomChromeHeight}
          />
        )}
        {currentTab === 'reminders' && (
          <RemindersScreen
            quickAddSignal={quickAddSignal}
            bottomInset={bottomChromeHeight}
          />
        )}
        {currentTab === 'control' && user.role === 'admin' && (
          <ControlScreen bottomInset={bottomChromeHeight} />
        )}
        {currentTab === 'ai' && <AiScreen user={user} />}
        {currentTab === 'settings' && (
          <SettingsScreen
            user={user}
            bottomInset={bottomChromeHeight}
            onLoggedOut={() => {
              setUser(null);
              setActiveTab('subscriptions');
            }}
          />
        )}
      </Animated.View>

      {/* Floating Top Bar */}
      <View
        pointerEvents="box-none"
        style={[styles.topBar, { top: insets.top + 8 }]}
      >
        <GlassIconButton
          icon={currentTab === 'settings' ? 'chevron-back' : 'settings-outline'}
          active={currentTab === 'settings'}
          onPress={() =>
            selectTab(currentTab === 'settings' ? 'subscriptions' : 'settings')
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
            <Ionicons name="add" size={22} color={theme.text} />
          </Pressable>
        </View>
      </View>

      {/* Floating Bottom Tab Bar + Detached Circular IA Button */}
      <View
        pointerEvents="box-none"
        style={[styles.bottomBarWrap, { bottom: Math.max(insets.bottom, 8) + 8 }]}
      >
        <View
          style={[
            styles.dockPill,
            {
              backgroundColor: theme.glassFillStrong,
              borderColor: theme.glassBorder,
              shadowColor: theme.shadowColor,
              shadowOpacity: theme.isDark ? 0.42 : 0.1,
            },
          ]}
        >
          {dockTabs.map((tab) => {
            const isActive = currentTab === tab.key;
            return (
              <Pressable
                key={tab.key}
                onPress={() => selectTab(tab.key)}
                style={({ pressed }) => [
                  styles.dockItem,
                  isActive && { backgroundColor: theme.accentSoft },
                  pressed && !isActive && { opacity: 0.72 },
                ]}
              >
                <Ionicons
                  name={isActive ? tab.activeIcon : tab.icon}
                  size={20}
                  color={isActive ? theme.text : theme.textSecondary}
                />
                <Text
                  style={[
                    styles.dockLabel,
                    {
                      color: isActive ? theme.text : theme.textSecondary,
                      fontWeight: isActive ? '700' : '600',
                    },
                  ]}
                  numberOfLines={1}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Pressable
          onPress={() => selectTab('ai')}
          accessibilityLabel="Asistente IA"
          style={({ pressed }) => [
            styles.aiOrb,
            {
              backgroundColor:
                currentTab === 'ai' ? theme.accent : theme.glassFillStrong,
              borderColor:
                currentTab === 'ai' ? theme.accent : theme.glassBorder,
              shadowColor: theme.shadowColor,
              shadowOpacity: theme.isDark ? 0.42 : 0.1,
              transform: [{ scale: pressed ? 0.94 : 1 }],
              opacity: pressed ? 0.88 : 1,
            },
          ]}
        >
          <Ionicons
            name={currentTab === 'ai' ? 'sparkles' : 'sparkles-outline'}
            size={22}
            color={currentTab === 'ai' ? theme.accentText : theme.text}
          />
        </Pressable>
      </View>
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <KairosShell />
      </ThemeProvider>
    </SafeAreaProvider>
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
  bottomBarWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    zIndex: 20,
  },
  dockPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: 62,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 6,
    gap: 4,
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 12 },
    shadowRadius: 24,
    elevation: 10,
  },
  dockItem: {
    flex: 1,
    height: 50,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    gap: 2,
  },
  dockLabel: {
    fontSize: 11,
    letterSpacing: -0.1,
  },
  aiOrb: {
    width: 62,
    height: 62,
    borderRadius: 31,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 12 },
    shadowRadius: 24,
    elevation: 10,
  },
});
