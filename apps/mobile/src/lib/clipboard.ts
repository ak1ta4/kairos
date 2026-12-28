import { NativeModules, Share } from 'react-native';

/**
 * Copies text to the system clipboard when native Clipboard is available,
 * falling back cleanly to the native iOS/Android Share sheet (which offers "Copy").
 */
export async function copyText(text: string): Promise<'copied' | 'shared'> {
  try {
    const nativeClipboard = NativeModules?.Clipboard as
      | { setString?: (value: string) => void }
      | undefined;
    if (nativeClipboard && typeof nativeClipboard.setString === 'function') {
      nativeClipboard.setString(text);
      return 'copied';
    }
  } catch {
    // fall through to Share sheet
  }

  try {
    // Dynamic require fallback for RN's legacy Clipboard module if present
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const rn = require('react-native') as {
      Clipboard?: { setString?: (value: string) => void };
    };
    if (rn?.Clipboard && typeof rn.Clipboard.setString === 'function') {
      rn.Clipboard.setString(text);
      return 'copied';
    }
  } catch {
    // fall through to Share sheet
  }

  await Share.share({ message: text });
  return 'shared';
}
