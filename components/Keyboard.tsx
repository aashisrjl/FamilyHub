import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  Dimensions,
  Keyboard,
  Platform,
  ScrollView,
  TextInput,
  View,
  type KeyboardEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewProps,
  type ViewStyle,
} from 'react-native';

/**
 * Keyboard handling that works the same on Android and iPhone.
 *
 * On Android (Expo 54 draws edge-to-edge) the screen no longer shrinks when
 * the keyboard opens, so anything near the bottom was hidden behind it.
 * These helpers measure how much of a view the keyboard covers and move the
 * content out of the way.
 */

const SHOW = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
const HIDE = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
const GAP = 16; // space kept between the typed-in box and the keyboard

/** Top edge of the keyboard on screen (null when it's closed). */
export function useKeyboardTop(): number | null {
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const s = Keyboard.addListener(SHOW, (e: KeyboardEvent) => setTop(keyboardTopOf(e)));
    const h = Keyboard.addListener(HIDE, () => setTop(null));
    return () => {
      s.remove();
      h.remove();
    };
  }, []);
  return top;
}

function keyboardTopOf(e: KeyboardEvent) {
  const { screenY, height } = e.endCoordinates;
  // some Android phones report screenY 0: work it out from the height
  return screenY > 0 ? screenY : Dimensions.get('screen').height - height;
}

/**
 * How many pixels of this view the keyboard covers (0 when closed, or when
 * the system already made room).
 */
export function useKeyboardOverlap(ref: RefObject<View | null>): number {
  const [overlap, setOverlap] = useState(0);
  const top = useKeyboardTop();
  useEffect(() => {
    if (top == null) {
      setOverlap(0);
      return;
    }
    // wait a frame so the view has its final position
    const id = setTimeout(() => {
      ref.current?.measureInWindow((_x, y, _w, h) => {
        setOverlap(Math.max(0, Math.round(y + h - top)));
      });
    }, 16);
    return () => clearTimeout(id);
  }, [top, ref]);
  return overlap;
}

/** Scrolls `scroll` so the focused text box sits above the keyboard. */
function revealFocused(scroll: ScrollView | null, offsetY: number, keyboardTop: number) {
  const input = TextInput.State.currentlyFocusedInput?.() as unknown as
    | { measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void }
    | null;
  if (!scroll || !input?.measureInWindow) return;
  input.measureInWindow((_x, y, _w, h) => {
    const limit = keyboardTop - GAP;
    if (y + h > limit) scroll.scrollTo({ y: offsetY + (y + h - limit), animated: true });
  });
}

/**
 * A ScrollView that keeps the box you're typing in visible above the
 * keyboard: it adds room at the bottom for the keyboard and scrolls the
 * focused box into view. Use it in place of ScrollView wherever people type.
 */
type KeyboardScrollProps = ScrollViewProps & {
  /** Add room for the keyboard at the bottom (off when the container lifts itself, like a sheet). */
  keyboardSpace?: boolean;
};

export const KeyboardScrollView = forwardRef<ScrollView, KeyboardScrollProps>(function KeyboardScrollView(
  { children, onScroll, contentContainerStyle, keyboardShouldPersistTaps = 'handled', keyboardSpace = true, ...rest },
  ref
) {
  const scrollRef = useRef<ScrollView>(null);
  const frameRef = useRef<View>(null);
  const offset = useRef(0);
  useImperativeHandle(ref, () => scrollRef.current as ScrollView);
  const top = useKeyboardTop();
  const measured = useKeyboardOverlap(frameRef);
  const overlap = keyboardSpace ? measured : 0;

  // when the keyboard opens (or the room for it is added), bring the box into view
  useEffect(() => {
    if (top == null) return;
    // twice: once quickly, once after a sheet has finished moving up
    const a = setTimeout(() => revealFocused(scrollRef.current, offset.current, top), 60);
    const b = setTimeout(() => revealFocused(scrollRef.current, offset.current, top), 300);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [top, overlap]);

  // moving to another box while the keyboard is open
  const onFocusChange = useCallback(() => {
    if (top == null) return;
    setTimeout(() => revealFocused(scrollRef.current, offset.current, top), 120);
  }, [top]);

  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = e.nativeEvent.contentOffset.y;
    onScroll?.(e);
  };

  return (
    <View ref={frameRef} style={{ flexGrow: 1, flexShrink: 1 }} collapsable={false} onTouchEnd={onFocusChange}>
      <ScrollView
        ref={scrollRef}
        {...rest}
        keyboardShouldPersistTaps={keyboardShouldPersistTaps}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        contentContainerStyle={[contentContainerStyle, overlap > 0 && { paddingBottom: overlap + GAP }]}
      >
        {children}
      </ScrollView>
    </View>
  );
});

/**
 * A View that adds room at its bottom for the keyboard, so a typing bar at
 * the bottom (chat box, alarm keyword) moves up above it.
 */
export function KeyboardAvoider({ style, children }: { style?: ViewStyle | ViewStyle[]; children: ReactNode }) {
  const ref = useRef<View>(null);
  const overlap = useKeyboardOverlap(ref);
  return (
    <View ref={ref} collapsable={false} style={[style as ViewStyle, overlap > 0 && { paddingBottom: overlap }]}>
      {children}
    </View>
  );
}
