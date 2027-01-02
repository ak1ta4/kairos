import React, { useEffect, useRef, useState } from 'react';
import { type GestureResponderEvent, StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import type { Reminder } from '../types';
import { useTheme } from '../theme';

const HOLD_DELAY_MS = 250;
const MOVE_CANCEL_PX = 8;

export function useReminderDrag(rows: Reminder[]) {
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const heights = useSharedValue<Record<number, number>>({});
  const ys = useSharedValue<Record<number, number>>({});
  const ids = useSharedValue<number[]>([]);
  const groups = useSharedValue<boolean[]>([]);
  const source = useSharedValue(-1);
  const target = useSharedValue(-1);
  const offset = useSharedValue(0);
  const activeIdRef = useRef<number | null>(null);
  const heightsRef = useRef<Record<number, number>>({});
  const ysRef = useRef<Record<number, number>>({});
  const rowsRef = useRef<Reminder[]>(rows);

  useEffect(() => {
    rowsRef.current = rows;
    ids.value = rows.map((r) => r.id);
    groups.value = rows.map((r) => r.done);
    const valid = new Set(rows.map((r) => r.id));
    for (const k of Object.keys(heightsRef.current)) {
      const id = Number(k);
      if (!valid.has(id)) {
        delete heightsRef.current[id];
        delete ysRef.current[id];
      }
    }
    heights.value = { ...heightsRef.current };
    ys.value = { ...ysRef.current };
  }, [rows, ids, groups, heights, ys]);

  return {
    isDragging: draggingId !== null,
    draggingId,
    setDraggingId,
    activeIdRef,
    heights,
    ys,
    heightsRef,
    ysRef,
    rowsRef,
    ids,
    groups,
    source,
    target,
    offset,
  };
}

type Props = React.PropsWithChildren<{
  drag: ReturnType<typeof useReminderDrag>;
  id: number;
  index: number;
  dragEnabled: boolean;
  onDrop: (id: number, destination: number) => void;
  onPressBody?: () => void;
  onRowLayout?: (layout: { y: number; height: number }) => void;
  leading?: React.ReactNode;
}>;

// Pure long-press drag driven directly by row touch events + Reanimated
// transforms, avoiding RNGH/ScrollView gesture races on iOS.
export function DraggableReminder({
  drag,
  id,
  index,
  dragEnabled,
  onDrop,
  onPressBody,
  onRowLayout,
  leading,
  children,
}: Props) {
  const { theme } = useTheme();
  const {
    heights,
    ys,
    heightsRef,
    ysRef,
    rowsRef,
    source,
    target,
    offset,
    activeIdRef,
    setDraggingId,
  } = drag;

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startRef = useRef({ x: 0, y: 0, moved: false, grabbed: false, dest: index });
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
      if (activeIdRef.current === id) {
        activeIdRef.current = null;
        source.value = -1;
        target.value = -1;
        offset.value = 0;
      }
    };
  }, [activeIdRef, id, offset, source, target]);

  useEffect(() => {
    if (source.value === -1) {
      offset.value = 0;
    }
  }, [index, source, offset]);

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const resetVisuals = () => {
    activeIdRef.current = null;
    source.value = -1;
    target.value = -1;
    offset.value = 0;
    if (mountedRef.current) setDraggingId(null);
  };

  const computeDestination = (dy: number) => {
    const list = rowsRef.current;
    const hMap = heightsRef.current;
    const origin = list[index];
    if (!origin) return { destination: index, clampedDy: 0 };

    const step = dy < 0 ? -1 : 1;
    let distance = 0;
    let destination = index;
    for (let i = index + step; i >= 0 && i < list.length; i += step) {
      if (list[i].done !== origin.done) break;
      const h = hMap[list[i].id];
      if (!h) break;
      if (Math.abs(dy) >= distance + h / 2) destination = i;
      distance += h;
      if (distance >= Math.abs(dy)) break;
    }
    return {
      destination,
      clampedDy: step * Math.min(distance, Math.abs(dy)),
    };
  };

  const handleTouchStart = (e: GestureResponderEvent) => {
    clearTimer();
    const { pageX, pageY } = e.nativeEvent;
    startRef.current = { x: pageX, y: pageY, moved: false, grabbed: false, dest: index };
    if (!dragEnabled || activeIdRef.current !== null) return;

    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (!mountedRef.current || startRef.current.moved || activeIdRef.current !== null) {
        return;
      }
      startRef.current.grabbed = true;
      startRef.current.dest = index;
      activeIdRef.current = id;
      offset.value = 0;
      target.value = index;
      source.value = index;
      setDraggingId(id);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    }, HOLD_DELAY_MS);
  };

  const handleTouchMove = (e: GestureResponderEvent) => {
    const st = startRef.current;
    const dx = Math.abs(e.nativeEvent.pageX - st.x);
    const dy = e.nativeEvent.pageY - st.y;

    if (!st.grabbed) {
      if (dx > MOVE_CANCEL_PX || Math.abs(dy) > MOVE_CANCEL_PX) {
        st.moved = true;
        clearTimer();
      }
      return;
    }

    const { destination, clampedDy } = computeDestination(dy);
    offset.value = clampedDy;
    if (destination !== st.dest) {
      st.dest = destination;
      target.value = destination;
      Haptics.selectionAsync().catch(() => {});
    }
  };

  const handleTouchEnd = () => {
    clearTimer();
    const st = startRef.current;
    if (st.grabbed) {
      const dest = st.dest;
      st.grabbed = false;
      resetVisuals();
      if (dest !== index) {
        onDrop(id, dest);
      }
      return;
    }
    if (!st.moved && onPressBody) {
      onPressBody();
    }
  };

  const handleTouchCancel = () => {
    clearTimer();
    if (startRef.current.grabbed) {
      startRef.current.grabbed = false;
      resetVisuals();
    }
  };

  const surface = theme.isDark ? theme.sheetFill : theme.glassFillStrong;
  const accentBorder = theme.accentBorder;
  const style = useAnimatedStyle(() => {
    const from = source.value;
    const to = target.value;
    const active = from === index;
    const listIds = drag.ids.value;
    const shift =
      from < 0
        ? 0
        : index > from && index <= to
          ? -1
          : index < from && index >= to
            ? 1
            : 0;
    const spring = { damping: 24, stiffness: 340 };
    return {
      zIndex: active ? 25 : 0,
      elevation: active ? 8 : 0,
      opacity: active ? 0.92 : 1,
      backgroundColor: active ? surface : 'transparent',
      borderWidth: active ? 1 : 0,
      borderColor: active ? accentBorder : 'transparent',
      shadowOpacity: active ? 0.28 : 0,
      transform: [
        {
          translateY: active
            ? offset.value
            : from < 0
              ? 0
              : withSpring(shift * (heights.value[listIds[from]] ?? 0), spring),
        },
        { scale: withSpring(active ? 1.022 : 1, spring) },
      ],
    };
  }, [index, surface, accentBorder]);

  return (
    <Animated.View
      onLayout={({ nativeEvent: { layout } }) => {
        heightsRef.current[id] = layout.height;
        ysRef.current[id] = layout.y;
        heights.value = { ...heightsRef.current };
        ys.value = { ...ysRef.current };
        onRowLayout?.({ y: layout.y, height: layout.height });
      }}
      style={[
        { borderRadius: 14, shadowRadius: 14, shadowOffset: { width: 0, height: 8 } },
        style,
      ]}
    >
      <View style={styles.rowInner}>
        {leading}
        <View
          style={styles.bodyFlex}
          onTouchStart={onPressBody || dragEnabled ? handleTouchStart : undefined}
          onTouchMove={onPressBody || dragEnabled ? handleTouchMove : undefined}
          onTouchEnd={onPressBody || dragEnabled ? handleTouchEnd : undefined}
          onTouchCancel={onPressBody || dragEnabled ? handleTouchCancel : undefined}
        >
          {children}
        </View>
      </View>
    </Animated.View>
  );
}

// Top-level overlay insertion marker rendered as a sibling above all rows
// so the lifted dragged card (zIndex 25) can never obscure the drop seam.
export function ReminderDropIndicator({
  drag,
}: {
  drag: ReturnType<typeof useReminderDrag>;
}) {
  const { theme } = useTheme();
  const { source, target, ids, ys, heights } = drag;
  const wasVisible = useSharedValue(false);

  const indicatorStyle = useAnimatedStyle(() => {
    const from = source.value;
    const to = target.value;
    const active = from >= 0 && to >= 0 && to !== from;
    const targetId = active ? ids.value[to] : undefined;
    const targetY = targetId !== undefined ? ys.value[targetId] : undefined;
    const targetH = targetId !== undefined ? heights.value[targetId] : undefined;
    const hasCoords = targetY !== undefined && targetH !== undefined;
    const visible = active && hasCoords;
    // Exact boundary of the empty drop slot (works with variable row heights).
    const seamY = hasCoords ? (to < from ? targetY : targetY + targetH) : 0;
    const shouldSnap = visible && !wasVisible.value;
    wasVisible.value = visible;
    return {
      opacity: visible ? 1 : 0,
      transform: [
        {
          translateY: !visible
            ? seamY - 5
            : shouldSnap
              ? seamY - 5
              : withSpring(seamY - 5, { damping: 28, stiffness: 440 }),
        },
        { scaleX: withSpring(visible ? 1 : 0.88, { damping: 24, stiffness: 360 }) },
      ],
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.markerOverlay, indicatorStyle]}
    >
      <View
        style={[
          styles.markerDot,
          { backgroundColor: theme.accent, shadowColor: theme.accent },
        ]}
      />
      <View
        style={[
          styles.markerLine,
          { backgroundColor: theme.accent, shadowColor: theme.accent },
        ]}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  rowInner: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  bodyFlex: {
    flex: 1,
  },
  markerOverlay: {
    position: 'absolute',
    top: 0,
    left: 2,
    right: 2,
    height: 10,
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 40,
    elevation: 12,
  },
  markerDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    shadowOpacity: 0.7,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 0 },
  },
  markerLine: {
    flex: 1,
    height: 2.5,
    borderRadius: 2,
    marginLeft: -1,
    shadowOpacity: 0.55,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 0 },
  },
});
