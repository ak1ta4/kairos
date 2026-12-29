import React, { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme';

const ICON_SLUGS: ReadonlyArray<{ match: RegExp; slug: string; darkSlug?: string }> = [
  { match: /jellyfin/i, slug: 'jellyfin' },
  { match: /seerr/i, slug: 'jellyseerr' },
  { match: /immich/i, slug: 'immich' },
  { match: /radarr/i, slug: 'radarr' },
  { match: /sonarr/i, slug: 'sonarr' },
  { match: /prowlarr/i, slug: 'prowlarr' },
  { match: /syncthing/i, slug: 'syncthing' },
  { match: /vaultwarden/i, slug: 'vaultwarden', darkSlug: 'vaultwarden-light' },
  { match: /obsidian/i, slug: 'obsidian' },
  { match: /adguard/i, slug: 'adguard-home' },
  { match: /tailscale/i, slug: 'tailscale', darkSlug: 'tailscale-light' },
  { match: /wazuh/i, slug: 'wazuh' },
  { match: /beszel/i, slug: 'beszel' },
  { match: /dozzle/i, slug: 'dozzle' },
];

function resolveSlug(name: string, isDark: boolean): string | null {
  for (const entry of ICON_SLUGS) {
    if (entry.match.test(name)) {
      return isDark && entry.darkSlug ? entry.darkSlug : entry.slug;
    }
  }
  return null;
}

function resolveFallbackIcon(name: string): keyof typeof Ionicons.glyphMap {
  if (/carpeta|red|smb|nas|disco|files/i.test(name)) return 'folder-outline';
  if (/t3\s*code|code|ide|editor/i.test(name)) return 'code-slash-outline';
  if (/server|homelab|panel/i.test(name)) return 'server-outline';
  return 'globe-outline';
}

interface ServiceIconProps {
  name: string;
  size?: number;
}

export function ServiceIcon({ name, size = 30 }: ServiceIconProps) {
  const { theme } = useTheme();
  const [failed, setFailed] = useState(false);

  const slug = resolveSlug(name, theme.isDark);

  if (slug && !failed) {
    return (
      <Image
        source={{
          uri: `https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/png/${slug}.png`,
        }}
        style={{ width: size, height: size }}
        resizeMode="contain"
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <View style={[styles.fallbackWrap, { width: size, height: size }]}>
      <Ionicons
        name={resolveFallbackIcon(name)}
        size={Math.round(size * 0.8)}
        color={theme.accent}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fallbackWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
