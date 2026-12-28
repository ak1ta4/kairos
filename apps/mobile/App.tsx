import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { api, getStoredToken } from './src/lib/api';
import { colors } from './src/theme';
import type { UserPublic } from './src/types';
import { LoginScreen } from './src/screens/LoginScreen';
import { SubscriptionsScreen } from './src/screens/SubscriptionsScreen';
import { RemindersScreen } from './src/screens/RemindersScreen';
import { AiScreen } from './src/screens/AiScreen';
import { ControlScreen } from './src/screens/ControlScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';

type TabKey = 'subscriptions' | 'reminders' | 'ai' | 'control' | 'settings';

interface TabItem {
  key: TabKey;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
}

export default function App() {
  const [user, setUser] = useState<UserPublic | null>(null);
  const [booting, setBooting] = useState(true);
  const [activeTab, setActiveTab] = useState<TabKey>('subscriptions');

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
      <SafeAreaView style={styles.bootRoot}>
        <StatusBar style="light" />
        <ActivityIndicator color={colors.accent} size="large" />
      </SafeAreaView>
    );
  }

  if (!user) {
    return (
      <SafeAreaView style={styles.root}>
        <StatusBar style="light" />
        <LoginScreen
          onLoggedIn={(u) => {
            setUser(u);
            setActiveTab('subscriptions');
          }}
        />
      </SafeAreaView>
    );
  }

  const tabs: TabItem[] = [
    {
      key: 'subscriptions',
      label: 'Pagos',
      icon: 'pie-chart-outline',
      activeIcon: 'pie-chart',
    },
    {
      key: 'reminders',
      label: 'Avisos',
      icon: 'checkbox-outline',
      activeIcon: 'checkbox',
    },
    {
      key: 'ai',
      label: 'IA',
      icon: 'sparkles-outline',
      activeIcon: 'sparkles',
    },
    ...(user.role === 'admin'
      ? [
          {
            key: 'control' as const,
            label: 'Control',
            icon: 'power-outline' as const,
            activeIcon: 'power' as const,
          },
        ]
      : []),
    {
      key: 'settings',
      label: 'Ajustes',
      icon: 'settings-outline',
      activeIcon: 'settings',
    },
  ];

  const currentTab: TabKey =
    activeTab === 'control' && user.role !== 'admin' ? 'subscriptions' : activeTab;

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.screenContainer}>
        {currentTab === 'subscriptions' && <SubscriptionsScreen />}
        {currentTab === 'reminders' && <RemindersScreen />}
        {currentTab === 'ai' && <AiScreen user={user} />}
        {currentTab === 'control' && user.role === 'admin' && <ControlScreen />}
        {currentTab === 'settings' && (
          <SettingsScreen
            user={user}
            onLoggedOut={() => {
              setUser(null);
              setActiveTab('subscriptions');
            }}
          />
        )}
      </View>

      <View style={styles.tabBar}>
        {tabs.map((tab) => {
          const isActive = currentTab === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={styles.tabItem}
              onPress={() => setActiveTab(tab.key)}
              activeOpacity={0.75}
            >
              <Ionicons
                name={isActive ? tab.activeIcon : tab.icon}
                size={22}
                color={isActive ? colors.accent : colors.textMuted}
              />
              <Text
                style={[
                  styles.tabLabel,
                  isActive && styles.tabLabelActive,
                ]}
              >
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  bootRoot: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  screenContainer: {
    flex: 1,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 8,
    paddingBottom: 6,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  tabLabel: {
    fontSize: 11,
    color: colors.textMuted,
    fontWeight: '500',
  },
  tabLabelActive: {
    color: colors.accent,
    fontWeight: '700',
  },
});
