import React, { useEffect, useState } from 'react';
import {
  LayoutChangeEvent,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import * as Haptics from 'expo-haptics';
import { useTheme } from '../theme';
import { ServiceIcon } from './ServiceIcon';
import type { HomelabServiceItem } from '../types';

const COLS = 4;
const ROW_HEIGHT = 94;
const SPRING_CFG = { damping: 20, stiffness: 240, mass: 0.85 };

function fireHapticLight() {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

function fireHapticMedium() {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
}

function fireHapticSelect() {
  Haptics.selectionAsync().catch(() => {});
}

interface DraggableTileProps {
  item: HomelabServiceItem;
  id: string;
  totalCount: number;
  cellWidth: number;
  positions: SharedValue<Record<string, number>>;
  reordering: boolean;
  showTop8Highlight: boolean;
  onCommitOrder: (nextPositions: Record<string, number>) => void;
  onPressItem: (item: HomelabServiceItem) => void;
  onDragStateChange?: (dragging: boolean) => void;
  index: number;
}

function DraggableTile({
  item,
  id,
  totalCount,
  cellWidth,
  positions,
  reordering,
  showTop8Highlight,
  onCommitOrder,
  onPressItem,
  onDragStateChange,
  index,
}: DraggableTileProps) {
  const { theme } = useTheme();
  const isDragging = useSharedValue(false);
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const jiggle = useSharedValue(0);

  useEffect(() => {
    if (reordering) {
      jiggle.value = withRepeat(
        withSequence(
          withTiming(-1.4, { duration: 115 }),
          withTiming(1.4, { duration: 115 })
        ),
        -1,
        true
      );
    } else {
      jiggle.value = withTiming(0, { duration: 120 });
    }
  }, [reordering, jiggle]);

  const slotIndex = useDerivedValue(() => positions.value[id] ?? 0);

  const pan = Gesture.Pan()
    .enabled(reordering)
    .maxPointers(1)
    .shouldCancelWhenOutside(false)
    .minDistance(2)
    .onStart(() => {
      'worklet';
      const idx = positions.value[id] ?? 0;
      const col = idx % COLS;
      const row = Math.floor(idx / COLS);
      startX.value = col * cellWidth;
      startY.value = row * ROW_HEIGHT;
      dragX.value = startX.value;
      dragY.value = startY.value;
      isDragging.value = true;
      if (onDragStateChange) scheduleOnRN(onDragStateChange, true);
      scheduleOnRN(fireHapticMedium);
    })
    .onUpdate((e) => {
      'worklet';
      if (!isDragging.value) return;
      dragX.value = startX.value + e.translationX;
      dragY.value = startY.value + e.translationY;

      const centerCol = Math.round(dragX.value / Math.max(1, cellWidth));
      const centerRow = Math.round(dragY.value / ROW_HEIGHT);
      const clampedCol = Math.max(0, Math.min(COLS - 1, centerCol));
      const maxRow = Math.max(0, Math.ceil(totalCount / COLS) - 1);
      const clampedRow = Math.max(0, Math.min(maxRow, centerRow));
      const targetIdx = Math.max(
        0,
        Math.min(totalCount - 1, clampedRow * COLS + clampedCol)
      );

      const currentIdx = positions.value[id] ?? 0;
      if (targetIdx !== currentIdx) {
        const next: Record<string, number> = { ...positions.value };
        const keys = Object.keys(next);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          if (k === id) continue;
          const pos = next[k];
          if (currentIdx < targetIdx) {
            if (pos > currentIdx && pos <= targetIdx) {
              next[k] = pos - 1;
            }
          } else if (pos >= targetIdx && pos < currentIdx) {
            next[k] = pos + 1;
          }
        }
        next[id] = targetIdx;
        positions.value = next;
        scheduleOnRN(fireHapticSelect);
      }
    })
    .onEnd(() => {
      'worklet';
      isDragging.value = false;
      if (onDragStateChange) scheduleOnRN(onDragStateChange, false);
      scheduleOnRN(fireHapticLight);
      scheduleOnRN(onCommitOrder, { ...positions.value });
    })
    .onFinalize(() => {
      'worklet';
      if (isDragging.value) {
        isDragging.value = false;
        if (onDragStateChange) scheduleOnRN(onDragStateChange, false);
      }
    });

  const animatedStyle = useAnimatedStyle(() => {
    const idx = slotIndex.value;
    const targetX = (idx % COLS) * cellWidth;
    const targetY = Math.floor(idx / COLS) * ROW_HEIGHT;

    const tx = isDragging.value ? dragX.value : withSpring(targetX, SPRING_CFG);
    const ty = isDragging.value ? dragY.value : withSpring(targetY, SPRING_CFG);
    const sc = withSpring(isDragging.value ? 1.12 : 1, {
      damping: 18,
      stiffness: 260,
    });
    const rot = isDragging.value ? '0deg' : `${jiggle.value}deg`;

    return {
      transform: [{ translateX: tx }, { translateY: ty }, { scale: sc }, { rotate: rot }],
      zIndex: isDragging.value ? 100 : 1,
      opacity: isDragging.value ? 0.96 : 1,
    };
  }, [cellWidth]);

  const isTop8 = index < 8;

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[
          styles.tileWrapper,
          { width: cellWidth, height: ROW_HEIGHT },
          animatedStyle,
        ]}
      >
        <Pressable
          disabled={reordering}
          onPress={() => onPressItem(item)}
          style={({ pressed }) => [
            styles.tileInner,
            !reordering && pressed && { opacity: 0.72, transform: [{ scale: 0.94 }] },
          ]}
        >
          <View
            style={[
              styles.iconBox,
              {
                backgroundColor: reordering
                  ? showTop8Highlight && isTop8
                    ? theme.accentSoft
                    : theme.glassFillSubtle
                  : theme.isDark
                    ? 'rgba(20, 20, 25, 0.85)'
                    : 'rgba(0, 0, 0, 0.04)',
                borderColor: reordering
                  ? showTop8Highlight && !isTop8
                    ? theme.glassBorder
                    : theme.accent
                  : theme.glassBorder,
              },
            ]}
          >
            <ServiceIcon name={item.nombre} size={30} />
          </View>
          <Text
            style={[styles.label, { color: theme.textSecondary }]}
            numberOfLines={1}
          >
            {item.nombre}
          </Text>
        </Pressable>
      </Animated.View>
    </GestureDetector>
  );
}

export interface DraggableShortcutGridProps {
  items: HomelabServiceItem[];
  reordering: boolean;
  showTop8Highlight?: boolean;
  onOrderChange: (orderedNames: string[]) => void;
  onPressService?: (item: HomelabServiceItem) => void;
  onDragStateChange?: (dragging: boolean) => void;
}

export function DraggableShortcutGrid({
  items,
  reordering,
  showTop8Highlight = false,
  onOrderChange,
  onPressService,
  onDragStateChange,
}: DraggableShortcutGridProps) {
  const [gridWidth, setGridWidth] = useState(0);
  const positions = useSharedValue<Record<string, number>>({});

  useEffect(() => {
    const map: Record<string, number> = {};
    items.forEach((it, i) => {
      map[it.nombre] = i;
    });
    positions.value = map;
  }, [items, positions]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && Math.abs(w - gridWidth) > 1) {
      setGridWidth(w);
    }
  };

  const handleCommit = (nextPos: Record<string, number>) => {
    const sorted = Object.entries(nextPos)
      .sort((a, b) => a[1] - b[1])
      .map(([name]) => name);
    if (sorted.length > 0) {
      onOrderChange(sorted);
    }
  };

  const handlePress = (s: HomelabServiceItem) => {
    if (onPressService) {
      fireHapticLight();
      onPressService(s);
      return;
    }
    if (!/^https?:\/\//i.test(s.url)) return;
    fireHapticLight();
    Linking.openURL(s.url).catch(() => {});
  };

  const cellWidth = gridWidth > 0 ? gridWidth / COLS : 0;
  const rows = Math.max(1, Math.ceil(items.length / COLS));

  return (
    <View style={{ width: '100%' }}>
      <View
        onLayout={handleLayout}
        style={[styles.gridContainer, { height: rows * ROW_HEIGHT }]}
      >
        {cellWidth > 0 &&
          items.map((item, idx) => (
            <DraggableTile
              key={item.nombre}
              id={item.nombre}
              index={idx}
              item={item}
              totalCount={items.length}
              cellWidth={cellWidth}
              positions={positions}
              reordering={reordering}
              showTop8Highlight={showTop8Highlight}
              onCommitOrder={handleCommit}
              onPressItem={handlePress}
              onDragStateChange={onDragStateChange}
            />
          ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  gridContainer: {
    width: '100%',
    position: 'relative',
  },
  tileWrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  tileInner: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    gap: 6,
  },
  iconBox: {
    width: 54,
    height: 54,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontSize: 11,
    fontWeight: '500',
    textAlign: 'center',
    width: '100%',
    paddingHorizontal: 2,
  },
});
