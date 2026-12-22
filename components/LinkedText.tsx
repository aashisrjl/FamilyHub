import { Linking, Platform, Text, type StyleProp, type TextStyle } from 'react-native';

// http(s)://…, www.…, or a bare domain like familyhub.example.com.np/path
const URL_RE =
  /\b((?:https?:\/\/|www\.)[^\s<>"']+|(?:[a-z0-9-]+\.)+(?:com|net|org|io|app|dev|np|in|co|me|info|edu|gov|ai)(?:\.[a-z]{2})?(?:\/[^\s<>"']*)?)/gi;
const TRAILING = /[).,!?;:'"\]]+$/;

function toHref(raw: string) {
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

/** Text with tappable links (opens in the browser). */
export function LinkedText({
  text,
  style,
  linkStyle,
}: {
  text: string;
  style?: StyleProp<TextStyle>;
  linkStyle?: StyleProp<TextStyle>;
}) {
  const parts: { t: string; href?: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    let raw = m[0];
    // keep sentence punctuation out of the link
    const trail = raw.match(TRAILING)?.[0] ?? '';
    if (trail) raw = raw.slice(0, -trail.length);
    if (start > last) parts.push({ t: text.slice(last, start) });
    parts.push({ t: raw, href: toHref(raw) });
    last = start + raw.length;
  }
  if (last < text.length) parts.push({ t: text.slice(last) });

  return (
    <Text style={style}>
      {parts.map((p, i) =>
        p.href ? (
          <Text
            key={i}
            style={[{ textDecorationLine: 'underline', fontWeight: '600' }, linkStyle]}
            accessibilityRole="link"
            onPress={() => {
              if (Platform.OS === 'web' && typeof window !== 'undefined') window.open(p.href, '_blank', 'noopener');
              else Linking.openURL(p.href!).catch(() => {});
            }}
          >
            {p.t}
          </Text>
        ) : (
          <Text key={i}>{p.t}</Text>
        )
      )}
    </Text>
  );
}
