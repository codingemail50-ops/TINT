import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { View, StyleSheet, BackHandler } from 'react-native';

// Screens that must cover the WHOLE app (edit mode, the sleep picker, the schedule settings) are drawn here, at
// the very top of the app, instead of in a phone pop-up window (Modal). A pop-up window takes a moment to open on
// a phone, so an animation that starts with it is half over, or missed, before anything shows. Drawn here, the
// first frame is the first frame of the animation, and it covers the tab bar and the status bar too.
//
//   <OverlayHost />        once, at the top of the app (App.tsx)
//   <Portal id="edit">     anything inside it is drawn by the host; removed when this unmounts
//     ...
//   </Portal>
//   useBackClose(fn)       the phone's Back button runs fn while the overlay is open

type Entry = { id: string; node: React.ReactNode };
let entries: Entry[] = [];
const subs = new Set<() => void>();
const emit = () => subs.forEach(fn => fn());

function put(id: string, node: React.ReactNode) {
  entries = entries.some(e => e.id === id) ? entries.map(e => (e.id === id ? { id, node } : e)) : [...entries, { id, node }];
  emit();
}
function remove(id: string) {
  if (!entries.some(e => e.id === id)) return;
  entries = entries.filter(e => e.id !== id);
  emit();
}

export const OverlayHost: React.FC = () => {
  const [, tick] = useState(0);
  useEffect(() => {
    const fn = () => tick(n => n + 1);
    subs.add(fn);
    return () => { subs.delete(fn); };
  }, []);
  if (entries.length === 0) return null;
  return (
    <View style={styles.host} pointerEvents="box-none" testID="overlay-host">
      {entries.map(e => <React.Fragment key={e.id}>{e.node}</React.Fragment>)}
    </View>
  );
};

/** Draws its children in the host. Updating them is cheap: pass a new element and the host redraws it. */
export const Portal: React.FC<{ id: string; children: React.ReactNode }> = ({ id, children }) => {
  // A layout effect runs before the screen is drawn, so the overlay is in the very first frame (no flash of nothing).
  useLayoutEffect(() => { put(id, children); });
  useLayoutEffect(() => () => remove(id), [id]);
  return null;
};

/** While mounted, the phone's Back button calls `fn` (and nothing else happens). */
export function useBackClose(fn: () => void, active = true): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!active) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { ref.current(); return true; });
    return () => sub.remove();
  }, [active]);
}

const styles = StyleSheet.create({
  host: { ...StyleSheet.absoluteFillObject, zIndex: 1000, elevation: 1000 },
});
