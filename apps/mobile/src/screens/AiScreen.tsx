import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../lib/api';
import { useTheme } from '../theme';
import { GlassCard } from '../components/Glass';
import type { UserPublic } from '../types';

interface AiScreenProps {
  user: UserPublic;
  topInset?: number;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

const QUICK_PROMPTS = [
  '¿Cuánto gasto al mes?',
  'Próximos cobros en 7 días',
  '¿Qué puedo recortar?',
];

export function AiScreen({ user, topInset = 0 }: AiScreenProps) {
  const { theme } = useTheme();
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Pregúntame sobre tus suscripciones, próximos cobros o recordatorios.',
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [remaining, setRemaining] = useState<number>(user.ai_daily_limit);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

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
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: res.answer,
        },
      ]);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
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
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    } finally {
      setSending(false);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 16 : 0}
    >
      <View style={[styles.headerRow, { paddingTop: topInset }]}>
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
            {remaining}/{user.ai_daily_limit}
          </Text>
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
            style={({ pressed }) => [
              styles.chip,
              {
                backgroundColor: theme.glassFill,
                borderColor: theme.glassBorder,
                opacity: pressed ? 0.8 : 1,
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
        keyboardShouldPersistTaps="handled"
      >
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          if (isUser) {
            return (
              <View
                key={msg.id}
                style={[styles.userBubble, { backgroundColor: theme.accent }]}
              >
                <Text style={styles.userBubbleText}>{msg.text}</Text>
              </View>
            );
          }
          return (
            <GlassCard
              key={msg.id}
              radius={22}
              style={styles.assistantWrap}
              contentStyle={styles.assistantBody}
            >
              <Text style={[styles.assistantText, { color: theme.text }]}>
                {msg.text}
              </Text>
            </GlassCard>
          );
        })}
        {sending ? (
          <GlassCard
            radius={22}
            style={styles.assistantWrap}
            contentStyle={styles.typingBody}
          >
            <ActivityIndicator size="small" color={theme.accent} />
            <Text style={[styles.typingText, { color: theme.textSecondary }]}>
              Pensando...
            </Text>
          </GlassCard>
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
          >
            <Ionicons name="arrow-up" size={20} color="#FFFFFF" />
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
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 6,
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
    color: '#FFFFFF',
    fontSize: 15,
    lineHeight: 21,
  },
  assistantWrap: {
    alignSelf: 'flex-start',
    maxWidth: '86%',
  },
  assistantBody: {
    paddingHorizontal: 15,
    paddingVertical: 11,
  },
  assistantText: {
    fontSize: 15,
    lineHeight: 21,
  },
  typingBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 15,
    paddingVertical: 11,
  },
  typingText: {
    fontSize: 14,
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
