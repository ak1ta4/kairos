import React, { useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  Easing,
  FadeInUp,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { cache } from '../lib/cache';
import { useTheme } from '../theme';
import { GlassCard } from '../components/Glass';
import type { AiStatusResponse, UserPublic } from '../types';

interface AiScreenProps {
  user: UserPublic;
  topInset?: number;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  meta?: string;
}

const QUICK_PROMPTS = [
  '¿Cuánto gasto este mes?',
  '¿Qué cobros vienen?',
  'Resumen del homelab',
  '¿Qué recordatorios tengo?',
];

function TypingDot({ delayMs, color }: { delayMs: number; color: string }) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withDelay(
      delayMs,
      withRepeat(
        withSequence(
          withTiming(1, { duration: 360, easing: Easing.out(Easing.cubic) }),
          withTiming(0, { duration: 360, easing: Easing.inOut(Easing.cubic) })
        ),
        -1,
        false
      )
    );
  }, [delayMs, progress]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: 0.35 + progress.value * 0.65,
    transform: [{ translateY: -progress.value * 4 }],
  }));

  return (
    <Animated.View
      style={[styles.typingDot, { backgroundColor: color }, animStyle]}
    />
  );
}

function formatProviderLabel(status: AiStatusResponse): string {
  const model = status.active_model || 'IA';
  const rawProv = (status.active_provider || '').toLowerCase();
  const prov =
    rawProv.includes('ollama') || rawProv.includes('local') || rawProv === 'fallback'
      ? 'local'
      : status.active_provider || 'nube';
  return `${model} · ${prov}`;
}

export function AiScreen({ user, topInset = 0 }: AiScreenProps) {
  const { theme } = useTheme();
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Pregúntame sobre tus suscripciones, gastos rápidos del mes, recordatorios o el estado del homelab.',
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [aiStatus, setAiStatus] = useState<AiStatusResponse | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [remaining, setRemaining] = useState<number>(user.ai_daily_limit);
  const [dailyLimit, setDailyLimit] = useState<number>(user.ai_daily_limit);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    let mounted = true;
    cache
      .getAiStatus()
      .then((cached) => {
        if (mounted && cached) {
          setAiStatus(cached);
          setRemaining(cached.usage.remaining);
          setDailyLimit(cached.usage.daily_limit);
        }
      })
      .catch(() => {});

    api
      .getAiStatus()
      .then((st) => {
        if (!mounted) return;
        setAiStatus(st);
        setStatusError(false);
        setRemaining(st.usage.remaining);
        setDailyLimit(st.usage.daily_limit);
        cache.setAiStatus(st).catch(() => {});
      })
      .catch(() => {
        if (mounted) setStatusError(true);
      });

    return () => {
      mounted = false;
    };
  }, []);

  async function sendQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);

    try {
      const res = await api.askAi(trimmed);
      setRemaining(res.usage.remaining);
      setDailyLimit(res.usage.daily_limit);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: res.answer,
          meta: `${res.model}${res.used_fallback ? ' · local' : ''}`,
        },
      ]);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {}
      );
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text:
            err instanceof Error
              ? err.message
              : 'No se pudo consultar al asistente.',
        },
      ]);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
        () => {}
      );
    } finally {
      setSending(false);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    }
  }

  const isAvailable = Boolean(aiStatus?.available);

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 16 : 0}
    >
      {/* Header + Live Status & Quota */}
      <View style={[styles.headerWrap, { paddingTop: topInset }]}>
        <View style={styles.headerRow}>
          <Text style={[styles.largeTitle, { color: theme.text }]}>
            Asistente
          </Text>
          <View
            style={[
              styles.quotaPill,
              {
                backgroundColor: theme.glassFill,
                borderColor: theme.glassBorder,
              },
            ]}
          >
            <Ionicons name="sparkles" size={13} color={theme.accent} />
            <Text style={[styles.quotaText, { color: theme.text }]}>
              {remaining}/{dailyLimit}
            </Text>
          </View>
        </View>

        {/* Live AI Provider/Model Pill */}
        <View style={styles.statusRow}>
          <View
            style={[
              styles.statusPill,
              {
                backgroundColor: isAvailable
                  ? theme.successSoft
                  : theme.glassFillSubtle,
                borderColor: isAvailable
                  ? 'rgba(184, 187, 38, 0.35)'
                  : theme.glassBorder,
              },
            ]}
          >
            <View
              style={[
                styles.statusDot,
                {
                  backgroundColor: isAvailable
                    ? theme.gruvGreen
                    : statusError
                      ? theme.gruvRed
                      : theme.gruvYellow,
                },
              ]}
            />
            <Text
              style={[
                styles.statusPillText,
                {
                  color: isAvailable ? theme.gruvGreen : theme.textSecondary,
                },
              ]}
              numberOfLines={1}
            >
              {aiStatus
                ? isAvailable
                  ? formatProviderLabel(aiStatus)
                  : 'IA sin configurar · añade API key (Gemini / OpenCode)'
                : statusError
                  ? 'Servidor IA sin conexión'
                  : 'Comprobando motor IA...'}
            </Text>
          </View>
        </View>
      </View>

      {/* Quick Prompt Glass Chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipsRow}
        style={styles.chipsScroll}
      >
        {QUICK_PROMPTS.map((prompt) => (
          <Pressable
            key={prompt}
            onPress={() => sendQuestion(prompt)}
            disabled={sending}
            style={({ pressed }) => [
              styles.chip,
              {
                backgroundColor: theme.glassFill,
                borderColor: theme.glassBorder,
                opacity: sending ? 0.5 : pressed ? 0.8 : 1,
                transform: [{ scale: pressed ? 0.96 : 1 }],
              },
            ]}
          >
            <Text style={[styles.chipText, { color: theme.text }]}>
              {prompt}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      {/* Chat Messages */}
      <ScrollView
        ref={scrollRef}
        style={styles.flex}
        contentContainerStyle={styles.messagesContent}
        showsVerticalScrollIndicator={false}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        onScrollBeginDrag={() => Keyboard.dismiss()}
        onContentSizeChange={() =>
          scrollRef.current?.scrollToEnd({ animated: true })
        }
      >
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          if (isUser) {
            return (
              <Animated.View
                key={msg.id}
                entering={FadeInUp.duration(180)}
                style={[styles.userBubble, { backgroundColor: theme.accent }]}
              >
                <Text style={[styles.userBubbleText, { color: theme.accentText }]}>
                  {msg.text}
                </Text>
              </Animated.View>
            );
          }
          return (
            <Animated.View
              key={msg.id}
              entering={FadeInUp.duration(200)}
              style={styles.assistantWrap}
            >
              <GlassCard radius={22} contentStyle={styles.assistantBody}>
                <Text style={[styles.assistantText, { color: theme.text }]}>
                  {msg.text}
                </Text>
                {msg.meta ? (
                  <Text
                    style={[styles.assistantMeta, { color: theme.textTertiary }]}
                  >
                    {msg.meta}
                  </Text>
                ) : null}
              </GlassCard>
            </Animated.View>
          );
        })}

        {sending ? (
          <Animated.View
            entering={FadeInUp.duration(160)}
            style={styles.assistantWrap}
          >
            <GlassCard radius={22} contentStyle={styles.typingBody}>
              <View style={styles.dotsRow}>
                <TypingDot delayMs={0} color={theme.accent} />
                <TypingDot delayMs={140} color={theme.accent} />
                <TypingDot delayMs={280} color={theme.accent} />
              </View>
              <Text style={[styles.typingText, { color: theme.textSecondary }]}>
                Analizando...
              </Text>
            </GlassCard>
          </Animated.View>
        ) : null}
      </ScrollView>

      {/* Floating Glass Input Bar */}
      <View style={styles.composerWrap}>
        <GlassCard radius={999} contentStyle={styles.composerInner}>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="Pregunta a Kairos..."
            placeholderTextColor={theme.textTertiary}
            onSubmitEditing={() => sendQuestion(input)}
            returnKeyType="send"
            style={[styles.composerInput, { color: theme.text }]}
          />
          <Pressable
            onPress={() => sendQuestion(input)}
            disabled={sending || !input.trim()}
            style={({ pressed }) => [
              styles.sendBtn,
              {
                backgroundColor: theme.accent,
                opacity: !input.trim() || sending ? 0.4 : pressed ? 0.85 : 1,
                transform: [{ scale: pressed ? 0.94 : 1 }],
              },
            ]}
            accessibilityLabel="Enviar pregunta"
          >
            <Ionicons name="arrow-up" size={20} color={theme.accentText} />
          </Pressable>
        </GlassCard>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  headerWrap: {
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 6,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  largeTitle: {
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -0.7,
  },
  quotaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  quotaText: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: '100%',
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.1,
    flexShrink: 1,
  },
  chipsScroll: {
    maxHeight: 44,
    marginBottom: 8,
  },
  chipsRow: {
    paddingHorizontal: 16,
    gap: 8,
    alignItems: 'center',
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  messagesContent: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 10,
  },
  userBubble: {
    alignSelf: 'flex-end',
    maxWidth: '82%',
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 22,
    borderBottomRightRadius: 6,
  },
  userBubbleText: {
    fontSize: 15,
    fontWeight: '500',
    lineHeight: 21,
  },
  assistantWrap: {
    alignSelf: 'flex-start',
    maxWidth: '88%',
  },
  assistantBody: {
    paddingHorizontal: 15,
    paddingVertical: 11,
    gap: 6,
  },
  assistantText: {
    fontSize: 15,
    lineHeight: 21,
  },
  assistantMeta: {
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  typingBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 15,
    paddingVertical: 12,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingTop: 2,
  },
  typingDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  typingText: {
    fontSize: 13,
    fontWeight: '500',
  },
  composerWrap: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 10,
  },
  composerInner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 6,
    paddingLeft: 16,
    gap: 8,
  },
  composerInput: {
    flex: 1,
    minHeight: 40,
    fontSize: 16,
  },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
