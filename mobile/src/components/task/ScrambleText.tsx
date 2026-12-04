import { useEffect, useRef, useState } from 'react';
import type { StyleProp, TextStyle } from 'react-native';

import { Text } from '@/components/ui/Text';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const FRAMES = 18;
const FRAME_MS = 32;

type Props = { text: string; style?: StyleProp<TextStyle>; numberOfLines?: number };

/**
 * When `text` changes (plain ↔ ciphertext), the old string dissolves into random base64 and the
 * new one resolves left to right. ~0.6 s; the final frame is always the exact new text.
 */
export function ScrambleText({ text, style, numberOfLines }: Props) {
  const [display, setDisplay] = useState(text);
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    let frame = 0;
    const id = setInterval(() => {
      frame += 1;
      const reveal = Math.floor((frame / FRAMES) * text.length);
      let out = text.slice(0, reveal);
      for (let i = reveal; i < text.length; i++) {
        out += text[i] === ' ' && Math.random() < 0.5 ? ' ' : B64[Math.floor(Math.random() * 64)];
      }
      setDisplay(frame >= FRAMES ? text : out);
      if (frame >= FRAMES) clearInterval(id);
    }, FRAME_MS);
    return () => clearInterval(id);
  }, [text]);

  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {display}
    </Text>
  );
}
