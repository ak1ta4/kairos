import React, { useEffect, useState } from 'react';
import {
  Image,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export interface CuratedBrandMeta {
  key: string;
  aliases: string[];
  color: string;
  inkColor?: string;
  domain?: string;
  /** High-res PNG slug on homarr-labs/dashboard-icons */
  homarrSlug?: string;
  /** Clean crisp vector Ionicon fallback rendered on official brand color */
  vectorIcon?: keyof typeof Ionicons.glyphMap;
  /** Short crisp monogram when no vector/image matches */
  monogram?: string;
  /** Whether PNG looks best on a light/dark tile */
  lightTile?: boolean;
}

const CURATED_BRANDS: CuratedBrandMeta[] = [
  // Streaming & Media
  {
    key: 'netflix',
    aliases: ['netflix'],
    color: '#E50914',
    domain: 'netflix.com',
    homarrSlug: 'netflix',
    monogram: 'N',
  },
  {
    key: 'spotify',
    aliases: ['spotify'],
    color: '#1DB954',
    domain: 'spotify.com',
    homarrSlug: 'spotify',
    vectorIcon: 'musical-notes',
  },
  {
    key: 'youtube',
    aliases: ['youtube', 'yt premium', 'yt music'],
    color: '#FF0000',
    domain: 'youtube.com',
    homarrSlug: 'youtube',
    vectorIcon: 'logo-youtube',
  },
  {
    key: 'disney',
    aliases: ['disney', 'disney+', 'disney plus'],
    color: '#113CCF',
    domain: 'disneyplus.com',
    homarrSlug: 'disney-plus',
    monogram: 'D+',
  },
  {
    key: 'hbo',
    aliases: ['hbo', 'hbo max', 'max'],
    color: '#002BE7',
    domain: 'max.com',
    homarrSlug: 'hbo-max',
    monogram: 'MAX',
  },
  {
    key: 'amazon-prime',
    aliases: ['amazon prime', 'prime video', 'amazon', 'prime'],
    color: '#00A8E1',
    domain: 'primevideo.com',
    homarrSlug: 'amazon-prime-video',
    vectorIcon: 'logo-amazon',
  },
  {
    key: 'apple-tv',
    aliases: ['apple tv', 'apple tv+', 'appletv'],
    color: '#1C1C1E',
    domain: 'tv.apple.com',
    homarrSlug: 'apple-tv',
    vectorIcon: 'tv',
  },
  {
    key: 'apple-one',
    aliases: ['apple one', 'apple music', 'applecare', 'apple'],
    color: '#1C1C1E',
    domain: 'apple.com',
    homarrSlug: 'apple',
    vectorIcon: 'logo-apple',
  },
  {
    key: 'icloud',
    aliases: ['icloud', 'icloud+'],
    color: '#0A84FF',
    domain: 'icloud.com',
    homarrSlug: 'icloud',
    vectorIcon: 'cloud',
  },
  {
    key: 'crunchyroll',
    aliases: ['crunchyroll'],
    color: '#F47521',
    domain: 'crunchyroll.com',
    homarrSlug: 'crunchyroll',
    monogram: 'CR',
  },
  {
    key: 'dazn',
    aliases: ['dazn'],
    color: '#0C161C',
    domain: 'dazn.com',
    monogram: 'DZ',
  },
  {
    key: 'twitch',
    aliases: ['twitch'],
    color: '#9146FF',
    domain: 'twitch.tv',
    homarrSlug: 'twitch',
    vectorIcon: 'logo-twitch',
  },
  // AI & Developer Tools
  {
    key: 'chatgpt',
    aliases: ['chatgpt', 'openai', 'gpt'],
    color: '#10A37F',
    domain: 'openai.com',
    homarrSlug: 'chatgpt',
    vectorIcon: 'sparkles',
  },
  {
    key: 'claude',
    aliases: ['claude', 'anthropic'],
    color: '#D97757',
    domain: 'claude.ai',
    homarrSlug: 'claude',
    vectorIcon: 'sparkles',
  },
  {
    key: 'github',
    aliases: ['github', 'copilot'],
    color: '#24292F',
    domain: 'github.com',
    homarrSlug: 'github',
    vectorIcon: 'logo-github',
  },
  {
    key: 'cursor',
    aliases: ['cursor'],
    color: '#18181B',
    domain: 'cursor.com',
    homarrSlug: 'cursor',
    vectorIcon: 'code-slash',
  },
  {
    key: 'notion',
    aliases: ['notion'],
    color: '#191919',
    domain: 'notion.so',
    homarrSlug: 'notion',
    monogram: 'N',
  },
  {
    key: 'figma',
    aliases: ['figma'],
    color: '#A259FF',
    domain: 'figma.com',
    homarrSlug: 'figma',
    vectorIcon: 'logo-figma',
  },
  {
    key: 'dropbox',
    aliases: ['dropbox'],
    color: '#0061FF',
    domain: 'dropbox.com',
    homarrSlug: 'dropbox',
    vectorIcon: 'logo-dropbox',
  },
  {
    key: 'google-one',
    aliases: ['google one', 'google drive', 'google workspace', 'google'],
    color: '#4285F4',
    domain: 'one.google.com',
    homarrSlug: 'google-drive',
    vectorIcon: 'logo-google',
  },
  {
    key: 'discord',
    aliases: ['discord', 'nitro'],
    color: '#5865F2',
    domain: 'discord.com',
    homarrSlug: 'discord',
    vectorIcon: 'logo-discord',
  },
  {
    key: 'adobe',
    aliases: ['adobe', 'photoshop', 'creative cloud'],
    color: '#FF0000',
    domain: 'adobe.com',
    homarrSlug: 'adobe',
    monogram: 'Ai',
  },
  {
    key: 'microsoft',
    aliases: ['microsoft', 'office 365', 'onedrive', 'm365'],
    color: '#00A4EF',
    domain: 'microsoft.com',
    homarrSlug: 'microsoft',
    vectorIcon: 'logo-microsoft',
  },
  {
    key: 'cloudflare',
    aliases: ['cloudflare'],
    color: '#F38020',
    domain: 'cloudflare.com',
    homarrSlug: 'cloudflare',
    vectorIcon: 'cloud',
  },
  {
    key: 'hetzner',
    aliases: ['hetzner'],
    color: '#D50C2D',
    domain: 'hetzner.com',
    homarrSlug: 'hetzner',
    vectorIcon: 'server',
  },
  {
    key: 'vercel',
    aliases: ['vercel'],
    color: '#111114',
    domain: 'vercel.com',
    homarrSlug: 'vercel',
    monogram: '▲',
  },
  // Gaming
  {
    key: 'playstation',
    aliases: ['playstation', 'ps plus', 'psn', 'ps5'],
    color: '#003791',
    domain: 'playstation.com',
    homarrSlug: 'playstation',
    vectorIcon: 'logo-playstation',
  },
  {
    key: 'xbox',
    aliases: ['xbox', 'game pass', 'gamepass'],
    color: '#107C10',
    domain: 'xbox.com',
    homarrSlug: 'xbox',
    vectorIcon: 'logo-xbox',
  },
  {
    key: 'nintendo',
    aliases: ['nintendo', 'switch online'],
    color: '#E60012',
    domain: 'nintendo.com',
    homarrSlug: 'nintendo',
    vectorIcon: 'game-controller',
  },
  // Telecom (Spain & EU)
  {
    key: 'movistar',
    aliases: ['movistar', 'o2'],
    color: '#019DF4',
    domain: 'movistar.es',
    monogram: 'M',
  },
  {
    key: 'digi',
    aliases: ['digi'],
    color: '#0056A6',
    domain: 'digimobil.es',
    monogram: 'DG',
  },
  {
    key: 'vodafone',
    aliases: ['vodafone', 'lowi'],
    color: '#E60000',
    domain: 'vodafone.es',
    monogram: 'V',
  },
  {
    key: 'orange',
    aliases: ['orange', 'jazztel', 'simyo'],
    color: '#FF7900',
    domain: 'orange.es',
    monogram: 'OR',
  },
  // Fitness & Lifestyle
  {
    key: 'gym',
    aliases: ['gimnasio', 'gym', 'basic-fit', 'basic fit', 'mcfit', 'vivagym', 'altafit', 'crossfit', 'fitness'],
    color: '#FE8019',
    vectorIcon: 'barbell',
  },
  // Supermarkets, Delivery, Mobility & Payments (Quick Expenses!)
  {
    key: 'mercadona',
    aliases: ['mercadona'],
    color: '#009A44',
    vectorIcon: 'cart',
  },
  {
    key: 'lidl',
    aliases: ['lidl'],
    color: '#0050AA',
    vectorIcon: 'basket',
  },
  {
    key: 'carrefour',
    aliases: ['carrefour', 'aldi', 'dia', 'alcampo', 'eroski', 'supermercado', 'super'],
    color: '#004E9E',
    vectorIcon: 'cart',
  },
  {
    key: 'uber',
    aliases: ['uber', 'uber eats', 'cabify', 'bolt'],
    color: '#18181B',
    domain: 'uber.com',
    homarrSlug: 'uber',
    vectorIcon: 'car',
  },
  {
    key: 'glovo',
    aliases: ['glovo', 'just eat', 'deliveroo'],
    color: '#FFC244',
    inkColor: '#14110F',
    vectorIcon: 'bicycle',
  },
  {
    key: 'paypal',
    aliases: ['paypal'],
    color: '#003087',
    domain: 'paypal.com',
    homarrSlug: 'paypal',
    vectorIcon: 'logo-paypal',
  },
  // Utilities & Everyday Quick Expense Categories
  {
    key: 'luz',
    aliases: ['luz', 'electricidad', 'iberdrola', 'endesa', 'naturgy', 'repsol luz', 'octopus'],
    color: '#FABD2F',
    inkColor: '#14110F',
    vectorIcon: 'flash',
  },
  {
    key: 'agua',
    aliases: ['agua', 'canal de isabel', 'aqualia', 'agbar'],
    color: '#0EA5E9',
    vectorIcon: 'water',
  },
  {
    key: 'internet',
    aliases: ['internet', 'fibra', 'wifi', 'telefono', 'movil'],
    color: '#8EC07C',
    inkColor: '#14110F',
    vectorIcon: 'wifi',
  },
  {
    key: 'alquiler',
    aliases: ['alquiler', 'hipoteca', 'vivienda', 'casa', 'comunidad'],
    color: '#D65D0E',
    vectorIcon: 'home',
  },
  {
    key: 'cafe',
    aliases: ['cafe', 'cafeteria', 'starbucks', 'desayuno'],
    color: '#92400E',
    vectorIcon: 'cafe',
  },
  {
    key: 'comida',
    aliases: ['comida', 'restaurante', 'cena', 'bar', 'burger', 'pizza', 'mcdonald'],
    color: '#EA580C',
    vectorIcon: 'restaurant',
  },
  {
    key: 'transporte',
    aliases: ['transporte', 'metro', 'bus', 'renfe', 'gasolina', 'repsol', 'cepsa', 'parking'],
    color: '#0284C7',
    vectorIcon: 'train',
  },
  {
    key: 'salud',
    aliases: ['farmacia', 'salud', 'medico', 'dentista'],
    color: '#16A34A',
    vectorIcon: 'medkit',
  },
  {
    key: 'ocio',
    aliases: ['ocio', 'cine', 'entradas', 'concierto'],
    color: '#9333EA',
    vectorIcon: 'ticket',
  },
  {
    key: 'compras',
    aliases: ['compras', 'zara', 'ikea', 'el corte ingles', 'decathlon', 'tienda'],
    color: '#E11D48',
    vectorIcon: 'bag-handle',
  },
];

const FALLBACK_PALETTE = [
  '#FE8019',
  '#D65D0E',
  '#458588',
  '#B16286',
  '#689D6A',
  '#D79921',
  '#CC241D',
  '#5E5CE6',
];

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function hashColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) | 0;
  }
  return FALLBACK_PALETTE[Math.abs(h) % FALLBACK_PALETTE.length];
}

export function resolveBrandMeta(
  name: string,
  domain?: string | null,
  color?: string | null
) {
  const normalized = normalizeText(name || '');
  // Prefer longest alias match so "apple tv+" beats "apple", "amazon prime" beats "amazon"
  let matched: CuratedBrandMeta | undefined;
  let bestLen = 0;
  for (const b of CURATED_BRANDS) {
    for (const alias of b.aliases) {
      if (normalized.includes(alias) && alias.length > bestLen) {
        matched = b;
        bestLen = alias.length;
      }
    }
  }

  const cleanDomain =
    domain?.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '') ||
    matched?.domain ||
    null;

  const resolvedColor = color || matched?.color || hashColor(name || 'K');
  const inkColor = matched?.inkColor ?? '#FFFFFF';
  const monogram =
    matched?.monogram || (name.trim().charAt(0) || 'K').toUpperCase();

  return {
    matched,
    domain: cleanDomain,
    homarrSlug: matched?.homarrSlug ?? null,
    vectorIcon: matched?.vectorIcon,
    color: resolvedColor,
    inkColor,
    monogram,
  };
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
  const brand = resolveBrandMeta(name, domain, color);
  const radius = borderRadius ?? Math.round(size * 0.28);

  // Stage 0: homarr-labs high-res PNG (if curated slug exists)
  // Stage 1: Google 128px PNG favicon (if domain exists and no vector-only utility)
  // Stage 2: Crisp Ionicon vector or bold monogram on official brand background color
  const [stage, setStage] = useState<0 | 1 | 2>(() => {
    if (brand.homarrSlug) return 0;
    if (brand.domain && !brand.vectorIcon) return 1;
    return 2;
  });

  useEffect(() => {
    if (brand.homarrSlug) setStage(0);
    else if (brand.domain && !brand.vectorIcon) setStage(1);
    else setStage(2);
  }, [brand.homarrSlug, brand.domain, brand.vectorIcon, name]);

  let uri: string | undefined;
  if (stage === 0 && brand.homarrSlug) {
    uri = `https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/png/${brand.homarrSlug}.png`;
  } else if (stage === 1 && brand.domain) {
    uri = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(
      brand.domain
    )}&sz=128`;
  }

  const showImage = Boolean(uri) && stage < 2;
  const tileBg = showImage
    ? stage === 1
      ? '#FFFFFF'
      : 'rgba(20, 20, 25, 0.92)'
    : brand.color;

  const handleImageError = () => {
    if (stage === 0 && brand.domain && !brand.vectorIcon) {
      setStage(1);
    } else {
      setStage(2);
    }
  };

  return (
    <View
      style={[
        styles.container,
        {
          width: size,
          height: size,
          borderRadius: radius,
          backgroundColor: tileBg,
        },
        style,
      ]}
    >
      {showImage && uri ? (
        <Image
          source={{ uri }}
          onError={handleImageError}
          style={{
            width: Math.round(size * 0.72),
            height: Math.round(size * 0.72),
            borderRadius: Math.max(2, Math.round(radius * 0.45)),
          }}
          resizeMode="contain"
        />
      ) : brand.vectorIcon ? (
        <Ionicons
          name={brand.vectorIcon}
          size={Math.round(size * 0.56)}
          color={brand.inkColor}
        />
      ) : (
        <Text
          style={[
            styles.initial,
            {
              color: brand.inkColor,
              fontSize:
                brand.monogram.length >= 3
                  ? Math.round(size * 0.31)
                  : brand.monogram.length === 2
                    ? Math.round(size * 0.38)
                    : Math.round(size * 0.46),
            },
          ]}
          numberOfLines={1}
        >
          {brand.monogram}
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
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  initial: {
    fontWeight: '800',
    letterSpacing: -0.4,
  },
});
