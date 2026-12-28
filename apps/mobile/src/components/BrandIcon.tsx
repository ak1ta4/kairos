import React, { useState } from 'react';
import { Image, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';

interface BrandMeta {
  domain: string;
  color: string;
}

const KNOWN_BRANDS: Array<{ match: string; meta: BrandMeta }> = [
  { match: 'netflix', meta: { domain: 'netflix.com', color: '#E50914' } },
  { match: 'spotify', meta: { domain: 'spotify.com', color: '#1DB954' } },
  { match: 'icloud', meta: { domain: 'icloud.com', color: '#0A84FF' } },
  { match: 'apple', meta: { domain: 'apple.com', color: '#111827' } },
  { match: 'youtube', meta: { domain: 'youtube.com', color: '#FF0000' } },
  { match: 'disney', meta: { domain: 'disneyplus.com', color: '#113CCF' } },
  { match: 'amazon', meta: { domain: 'amazon.com', color: '#FF9900' } },
  { match: 'prime', meta: { domain: 'primevideo.com', color: '#00A8E1' } },
  { match: 'chatgpt', meta: { domain: 'openai.com', color: '#10A37F' } },
  { match: 'openai', meta: { domain: 'openai.com', color: '#10A37F' } },
  { match: 'claude', meta: { domain: 'claude.ai', color: '#D97757' } },
  { match: 'anthropic', meta: { domain: 'anthropic.com', color: '#D97757' } },
  { match: 'hbo', meta: { domain: 'max.com', color: '#002BE7' } },
  { match: 'max', meta: { domain: 'max.com', color: '#002BE7' } },
  { match: 'twitch', meta: { domain: 'twitch.tv', color: '#9146FF' } },
  { match: 'github', meta: { domain: 'github.com', color: '#24292F' } },
  { match: 'notion', meta: { domain: 'notion.so', color: '#111827' } },
  { match: 'figma', meta: { domain: 'figma.com', color: '#A259FF' } },
  { match: 'adobe', meta: { domain: 'adobe.com', color: '#FF0000' } },
  { match: 'dropbox', meta: { domain: 'dropbox.com', color: '#0061FF' } },
  { match: 'google', meta: { domain: 'google.com', color: '#4285F4' } },
  { match: 'microsoft', meta: { domain: 'microsoft.com', color: '#00A4EF' } },
  { match: 'xbox', meta: { domain: 'xbox.com', color: '#107C10' } },
  { match: 'playstation', meta: { domain: 'playstation.com', color: '#003791' } },
  { match: 'nintendo', meta: { domain: 'nintendo.com', color: '#E60012' } },
  { match: 'hetzner', meta: { domain: 'hetzner.com', color: '#D50C2D' } },
  { match: 'cloudflare', meta: { domain: 'cloudflare.com', color: '#F38020' } },
  { match: 'vercel', meta: { domain: 'vercel.com', color: '#111827' } },
  { match: 'linear', meta: { domain: 'linear.app', color: '#5E6AD2' } },
  { match: 'slack', meta: { domain: 'slack.com', color: '#4A154B' } },
  { match: 'discord', meta: { domain: 'discord.com', color: '#5865F2' } },
  { match: 'linkedin', meta: { domain: 'linkedin.com', color: '#0A66C2' } },
  { match: 'strava', meta: { domain: 'strava.com', color: '#FC4C02' } },
  { match: 'duolingo', meta: { domain: 'duolingo.com', color: '#58CC02' } },
  { match: 'movistar', meta: { domain: 'movistar.es', color: '#019DF4' } },
  { match: 'digi', meta: { domain: 'digimobil.es', color: '#0056A6' } },
  { match: 'gym', meta: { domain: 'basic-fit.com', color: '#FF6B00' } },
];

const FALLBACK_PALETTE = [
  '#0A84FF',
  '#5E5CE6',
  '#FF375F',
  '#FF9F0A',
  '#30D158',
  '#64D2FF',
  '#BF5AF2',
  '#D97757',
];

function hashColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) | 0;
  }
  return FALLBACK_PALETTE[Math.abs(h) % FALLBACK_PALETTE.length];
}

function resolveBrand(name: string, domain?: string | null, color?: string | null) {
  const lower = name.toLowerCase();
  const matched = KNOWN_BRANDS.find((b) => lower.includes(b.match));
  const cleanDomain =
    domain?.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '') ||
    matched?.meta.domain ||
    null;
  const resolvedColor = color || matched?.meta.color || hashColor(name || 'S');
  const initial = (name.trim().charAt(0) || 'S').toUpperCase();
  return { domain: cleanDomain, color: resolvedColor, initial };
}

export interface BrandIconProps {
  name: string;
  domain?: string | null;
  color?: string | null;
  size?: number;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}

export function BrandIcon({
  name,
  domain,
  color,
  size = 32,
  borderRadius,
  style,
}: BrandIconProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const brand = resolveBrand(name, domain, color);
  const radius = borderRadius ?? Math.round(size * 0.28);

  const showImage = Boolean(brand.domain) && !imgFailed;
  const uri = brand.domain
    ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(brand.domain)}&sz=128`
    : undefined;

  return (
    <View
      style={[
        styles.container,
        {
          width: size,
          height: size,
          borderRadius: radius,
          backgroundColor: showImage ? '#FFFFFF' : brand.color,
        },
        style,
      ]}
    >
      {showImage && uri ? (
        <Image
          source={{ uri }}
          onError={() => setImgFailed(true)}
          style={{
            width: Math.round(size * 0.72),
            height: Math.round(size * 0.72),
            borderRadius: Math.max(2, Math.round(radius * 0.55)),
          }}
          resizeMode="contain"
        />
      ) : (
        <Text
          style={[
            styles.initial,
            { fontSize: Math.round(size * 0.46) },
          ]}
          numberOfLines={1}
        >
          {brand.initial}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(15, 23, 42, 0.12)',
  },
  initial: {
    color: '#FFFFFF',
    fontWeight: '700',
    letterSpacing: -0.3,
  },
});
