import React, { useMemo, useState } from 'react';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import * as Haptics from 'expo-haptics';
import type { Reminder } from '../types';
import { useTheme } from '../theme';

const tick = () => {
  Haptics.selectionAsync().catch(() => {});
};

export function useReminderDrag(rows: Reminder[]) {
  const [isDragging, setDragging] = useState(false);
  const heights = useSharedValue<Record<number, number>>({});
  const source = useSharedValue(-1);
  const target = useSharedValue(-1);
  const offset = useSharedValue(0);
  const ids = useMemo(() => rows.map((r) => r.id), [rows]);
  const groups = useMemo(() => rows.map((r) => r.done), [rows]);

  return { isDragging, setDragging, heights, source, target, offset, ids, groups };
}

type Props = React.PropsWithChildren<{
  drag: ReturnType<typeof useReminderDrag>;
  index: number;
  enabled: boolean;
  immediate: boolean;
  onDrop: (id: number, destination: number) => void;
}>;

export function DraggableReminder({
  drag,
  index,
  enabled,
  immediate,
  onDrop,
  children,
}: Props) {
  const { theme } = useTheme();
  const { heights, source, target, offset, ids, groups, setDragging } = drag;
  const id = ids[index];
  const start = () => {
    setDragging(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  };
  const finish = (destination: number) => {
    if (destination !== index) onDrop(id, destination);
    source.value = -1;
    setDragging(false);
  };

  const pan = Gesture.Pan().enabled(enabled).maxPointers(1);
  if (immediate) pan.minDistance(2);
  else pan.activateAfterLongPress(330);

  pan
    .onStart(() => {
      'worklet';
      if (source.value !== -1) return;
      offset.value = 0;
      target.value = index;
      source.value = index;
      scheduleOnRN(start);
    })
    .onUpdate((event) => {
      'worklet';
      if (source.value !== index) return;
      const dy = event.translationY;
      const step = dy < 0 ? -1 : 1;
      let distance = 0;
      let destination = index;
      // The leading edge crosses each neighbour's midpoint in layout space.
      // Transforms never feed back into the measured heights.
      for (let i = index + step; i >= 0 && i < ids.length; i += step) {
        if (groups[i] !== groups[index]) break;
        const height = heights.value[ids[i]];
        if (!height) break;
        if (Math.abs(dy) >= distance + height / 2) destination = i;
        distance += height;
        if (distance >= Math.abs(dy)) break;
      }
      offset.value = step * Math.min(distance, Math.abs(dy));
      if (destination !== target.value) {
        target.value = destination;
        scheduleOnRN(tick);
      }
    })
    .onFinalize((_, success) => {
      'worklet';
      if (source.value !== index) return;
      const destination = success ? target.value : index;
      if (destination === index) {
        offset.value = withSpring(0, { damping: 26, stiffness: 360 });
        source.value = -1;
        scheduleOnRN(finish, index);
        return;
      }
      const step = destination > index ? 1 : -1;
      let landing = 0;
      for (let i = index + step; i !== destination + step; i += step) {
        landing += step * (heights.value[ids[i]] ?? 0);
      }
      offset.value = withSpring(landing, { damping: 26, stiffness: 360 }, () => {
        scheduleOnRN(finish, destination);
      });
    });

  const surface = theme.isDark ? theme.sheetFill : theme.glassFillStrong;
  const style = useAnimatedStyle(() => {
    const from = source.value;
    const to = target.value;
    const active = from === index;
    const shift =
      from < 0
        ? 0
        : index > from && index <= to
          ? -1
          : index < from && index >= to
            ? 1
            : 0;
    const spring = { damping: 24, stiffness: 330 };
    return {
      zIndex: active ? 2 : 0,
      elevation: active ? 5 : 0,
      backgroundColor: active ? surface : 'transparent',
      shadowOpacity: active ? 0.18 : 0,
      transform: [
        {
          translateY: active
            ? offset.value
            : from < 0
              ? 0
              : withSpring(shift * (heights.value[ids[from]] ?? 0), spring),
        },
        { scale: withSpring(active ? 1.012 : 1, spring) },
      ],
    };
  });

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        onLayout={({ nativeEvent: { layout } }) => {
          heights.value = { ...heights.value, [id]: layout.height };
        }}
        style={[
          { borderRadius: 14, shadowRadius: 10, shadowOffset: { width: 0, height: 5 } },
          style,
        ]}
      >
        {children}
      </Animated.View>
    </GestureDetector>
  );
}
