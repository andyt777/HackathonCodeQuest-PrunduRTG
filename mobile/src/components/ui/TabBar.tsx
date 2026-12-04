import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import type { Tabs } from 'expo-router';
import { useEffect, useState, type ComponentProps } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, radius } from '@/theme';

import { Text } from './Text';

type IconName = ComponentProps<typeof Ionicons>['name'];
type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

export type TabItem = { name: string; title: string; icon: IconName; iconActive: IconName; badge?: number };

const SLIDE = { mass: 1, damping: 20, stiffness: 220 };

/**
 * Floating tab bar: a raised silk pill above the ink, with an indicator that slides to the active
 * tab. Only the routes listed in `items` are shown (hidden routes like Ședință stay reachable).
 */
export function TabBar({ state, navigateToTab, items }: TabBarProps & { items: TabItem[] }) {
  const insets = useSafeAreaInsets();
  const [width, setWidth] = useState(0);
  const activeName = state.routes[state.index]?.name;
  const activeIdx = Math.max(0, items.findIndex((t) => t.name === activeName));
  const itemW = width / items.length;
  const x = useSharedValue(0);

  useEffect(() => {
    x.set(withSpring(activeIdx * itemW, SLIDE));
  }, [activeIdx, itemW, x]);

  const indicator = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));

  return (
    <View style={[styles.wrap, { paddingBottom: Math.max(insets.bottom, 10) }]}>
      <View style={styles.bar} onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width - 12)}>
        {width > 0 && <Animated.View style={[styles.indicator, { width: itemW }, indicator]} />}
        {items.map((item) => {
          const route = state.routes.find((r) => r.name === item.name);
          if (!route) return null;
          const focused = item.name === activeName;
          return (
            <Pressable
              key={item.name}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={item.badge ? `${item.title}, ${item.badge} noi` : item.title}
              onPress={() => {
                if (focused) return;
                Haptics.selectionAsync();
                navigateToTab(route.key);
              }}
              style={styles.item}>
              <View>
                <Ionicons
                  name={focused ? item.iconActive : item.icon}
                  size={21}
                  color={focused ? colors.text : colors.textFaint}
                />
                {!!item.badge && (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{item.badge}</Text>
                  </View>
                )}
              </View>
              <Text style={[styles.label, focused && styles.labelOn]}>{item.title}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: colors.background, paddingHorizontal: 14, paddingTop: 6 },
  bar: {
    flexDirection: 'row',
    height: 62,
    padding: 6,
    borderRadius: radius.xl,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
    borderTopColor: colors.edge,
  },
  indicator: {
    position: 'absolute',
    top: 6,
    left: 6,
    bottom: 6,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  label: { color: colors.textFaint, fontSize: 10.5, fontWeight: '600' },
  labelOn: { color: colors.text },
  badge: {
    position: 'absolute',
    top: -5,
    right: -11,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.gold,
    borderWidth: 2,
    borderColor: colors.surfaceRaised,
  },
  badgeText: { color: colors.ink, fontSize: 9.5, fontWeight: '800' },
});
