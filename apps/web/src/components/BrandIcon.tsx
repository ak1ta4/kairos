import { useEffect, useState } from 'react';
import { pickSubColor } from '../lib/format';

export interface BrandMeta {
  domain?: string;
  color: string;
  monogram: string;
  dashboardSlug?: string;
  simpleSlug?: string;
}

const BRAND_RULES: ReadonlyArray<{ match: RegExp; meta: BrandMeta }> = [
  // Streaming & Entertainment
  { match: /netflix/i, meta: { domain: 'netflix.com', color: '#E50914', monogram: 'N', dashboardSlug: 'netflix', simpleSlug: 'netflix' } },
  { match: /spotify/i, meta: { domain: 'spotify.com', color: '#1DB954', monogram: 'S', dashboardSlug: 'spotify', simpleSlug: 'spotify' } },
  { match: /youtube/i, meta: { domain: 'youtube.com', color: '#FF0000', monogram: 'YT', dashboardSlug: 'youtube', simpleSlug: 'youtube' } },
  { match: /disney/i, meta: { domain: 'disneyplus.com', color: '#113CCF', monogram: 'D+', dashboardSlug: 'disney-plus' } },
  { match: /amazon\s*prime|prime\s*video|\bprime\b/i, meta: { domain: 'primevideo.com', color: '#00A8E1', monogram: 'P', simpleSlug: 'primevideo' } },
  { match: /amazon/i, meta: { domain: 'amazon.es', color: '#FF9900', monogram: 'a', simpleSlug: 'amazon' } },
  { match: /hbo|\bmax\b/i, meta: { domain: 'max.com', color: '#002BE7', monogram: 'M', simpleSlug: 'hbo' } },
  { match: /apple\s*tv/i, meta: { domain: 'tv.apple.com', color: '#18181B', monogram: 'tv', simpleSlug: 'appletv' } },
  { match: /apple\s*one/i, meta: { domain: 'apple.com', color: '#18181B', monogram: 'A1', simpleSlug: 'apple' } },
  { match: /icloud/i, meta: { domain: 'icloud.com', color: '#0A84FF', monogram: 'iC', simpleSlug: 'icloud' } },
  { match: /apple/i, meta: { domain: 'apple.com', color: '#18181B', monogram: 'AP', simpleSlug: 'apple' } },
  { match: /twitch/i, meta: { domain: 'twitch.tv', color: '#9146FF', monogram: 'TV', dashboardSlug: 'twitch', simpleSlug: 'twitch' } },
  { match: /crunchyroll/i, meta: { domain: 'crunchyroll.com', color: '#F47521', monogram: 'CR', simpleSlug: 'crunchyroll' } },
  { match: /dazn/i, meta: { domain: 'dazn.com', color: '#0C161C', monogram: 'DZ', simpleSlug: 'dazn' } },
  { match: /filmin/i, meta: { domain: 'filmin.es', color: '#059669', monogram: 'F' } },

  // AI & Dev & Productivity
  { match: /chatgpt|openai/i, meta: { domain: 'chatgpt.com', color: '#10A37F', monogram: 'AI', dashboardSlug: 'chatgpt', simpleSlug: 'openai' } },
  { match: /claude|anthropic/i, meta: { domain: 'claude.ai', color: '#D97757', monogram: 'CL', dashboardSlug: 'claude', simpleSlug: 'anthropic' } },
  { match: /github/i, meta: { domain: 'github.com', color: '#24292F', monogram: 'GH', dashboardSlug: 'github', simpleSlug: 'github' } },
  { match: /cursor/i, meta: { domain: 'cursor.com', color: '#18181B', monogram: 'CU', simpleSlug: 'cursor' } },
  { match: /notion/i, meta: { domain: 'notion.so', color: '#18181B', monogram: 'N', dashboardSlug: 'notion', simpleSlug: 'notion' } },
  { match: /figma/i, meta: { domain: 'figma.com', color: '#A259FF', monogram: 'F', dashboardSlug: 'figma', simpleSlug: 'figma' } },
  { match: /adobe/i, meta: { domain: 'adobe.com', color: '#FF0000', monogram: 'A', simpleSlug: 'adobe' } },
  { match: /dropbox/i, meta: { domain: 'dropbox.com', color: '#0061FF', monogram: 'DB', dashboardSlug: 'dropbox', simpleSlug: 'dropbox' } },
  { match: /google\s*one|gemini|google/i, meta: { domain: 'one.google.com', color: '#4285F4', monogram: 'G', dashboardSlug: 'google', simpleSlug: 'google' } },
  { match: /microsoft|office|365/i, meta: { domain: 'microsoft.com', color: '#00A4EF', monogram: 'MS', dashboardSlug: 'microsoft' } },
  { match: /slack/i, meta: { domain: 'slack.com', color: '#4A154B', monogram: 'SL', dashboardSlug: 'slack', simpleSlug: 'slack' } },
  { match: /linear/i, meta: { domain: 'linear.app', color: '#5E6AD2', monogram: 'L', simpleSlug: 'linear' } },
  { match: /vercel/i, meta: { domain: 'vercel.com', color: '#18181B', monogram: 'V', dashboardSlug: 'vercel', simpleSlug: 'vercel' } },
  { match: /cloudflare/i, meta: { domain: 'cloudflare.com', color: '#F38020', monogram: 'CF', dashboardSlug: 'cloudflare', simpleSlug: 'cloudflare' } },
  { match: /hetzner/i, meta: { domain: 'hetzner.com', color: '#D50C2D', monogram: 'HZ', simpleSlug: 'hetzner' } },
  { match: /1password/i, meta: { domain: '1password.com', color: '#0572EC', monogram: '1P', dashboardSlug: '1password', simpleSlug: '1password' } },
  { match: /bitwarden|vaultwarden/i, meta: { domain: 'bitwarden.com', color: '#175DDC', monogram: 'BW', dashboardSlug: 'bitwarden', simpleSlug: 'bitwarden' } },
  { match: /proton/i, meta: { domain: 'proton.me', color: '#6D4AFF', monogram: 'P', dashboardSlug: 'proton', simpleSlug: 'proton' } },

  // Gaming
  { match: /playstation|psn|ps\s*plus/i, meta: { domain: 'playstation.com', color: '#003791', monogram: 'PS', simpleSlug: 'playstation' } },
  { match: /xbox/i, meta: { domain: 'xbox.com', color: '#107C10', monogram: 'XB', simpleSlug: 'xbox' } },
  { match: /nintendo/i, meta: { domain: 'nintendo.com', color: '#E60012', monogram: 'NS', simpleSlug: 'nintendo' } },

  // Telecom & Fitness
  { match: /movistar/i, meta: { domain: 'movistar.es', color: '#019DF4', monogram: 'M', simpleSlug: 'movistar' } },
  { match: /digi/i, meta: { domain: 'digimobil.es', color: '#0055A5', monogram: 'DG' } },
  { match: /vodafone/i, meta: { domain: 'vodafone.es', color: '#E60000', monogram: 'VF', simpleSlug: 'vodafone' } },
  { match: /orange/i, meta: { domain: 'orange.es', color: '#FF7900', monogram: 'OR', simpleSlug: 'orange' } },
  { match: /gimnasio|\bgym\b|basic[\s-]*fit|mcfit|vivagym/i, meta: { domain: 'basic-fit.com', color: '#FE8019', monogram: 'GY' } },

  // Daily Merchants & Quick Expenses & Utilities
  { match: /mercadona/i, meta: { domain: 'mercadona.es', color: '#008C45', monogram: 'ME' } },
  { match: /lidl/i, meta: { domain: 'lidl.es', color: '#0050AA', monogram: 'LI', simpleSlug: 'lidl' } },
  { match: /carrefour/i, meta: { domain: 'carrefour.es', color: '#004E9E', monogram: 'CF', simpleSlug: 'carrefour' } },
  { match: /aldi/i, meta: { domain: 'aldi.es', color: '#004B93', monogram: 'AL', simpleSlug: 'aldi' } },
  { match: /uber/i, meta: { domain: 'uber.com', color: '#18181B', monogram: 'UB', simpleSlug: 'uber' } },
  { match: /glovo/i, meta: { domain: 'glovoapp.com', color: '#FFC244', monogram: 'GL' } },
  { match: /paypal/i, meta: { domain: 'paypal.com', color: '#003087', monogram: 'PP', simpleSlug: 'paypal' } },
  { match: /starbucks|caf[eé]/i, meta: { color: '#D65D0E', monogram: 'CF', simpleSlug: 'buymeacoffee' } },
  { match: /\bluz\b|electricidad|iberdrola|endesa|naturgy/i, meta: { color: '#FABD2F', monogram: '⚡' } },
  { match: /\bagua\b/i, meta: { color: '#0EA5E9', monogram: 'AG' } },
  { match: /internet|fibra/i, meta: { color: '#8EC07C', monogram: 'WF' } },
  { match: /alquiler|hipoteca|casa/i, meta: { color: '#FE8019', monogram: 'AQ' } },
];

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function resolveBrand(name: string): BrandMeta | null {
  const normalized = normalizeText(name);
  for (const rule of BRAND_RULES) {
    if (rule.match.test(name) || rule.match.test(normalized)) {
      return rule.meta;
    }
  }
  return null;
}

interface CandidateSource {
  url: string;
  mode: 'png' | 'simple' | 'favicon';
}

function buildCandidates(brand: BrandMeta | null, domain?: string | null): CandidateSource[] {
  const list: CandidateSource[] = [];
  if (brand?.dashboardSlug) {
    list.push({
      url: `https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/png/${brand.dashboardSlug}.png`,
      mode: 'png',
    });
  }
  if (brand?.simpleSlug) {
    list.push({
      url: `https://cdn.simpleicons.org/${brand.simpleSlug}/ffffff`,
      mode: 'simple',
    });
  }
  const cleanDomain =
    domain?.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '') || brand?.domain || null;
  if (cleanDomain) {
    list.push({
      url: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(cleanDomain)}&sz=128`,
      mode: 'favicon',
    });
  }
  return list;
}

interface BrandIconProps {
  name: string;
  id: number;
  domain?: string | null;
  color?: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<BrandIconProps['size']>, string> = {
  sm: 'h-7 w-7 rounded-lg text-[10px]',
  md: 'h-9 w-9 rounded-xl text-xs',
  lg: 'h-11 w-11 rounded-2xl text-sm',
};

export function BrandIcon({ name, id, domain, color, size = 'md', className = '' }: BrandIconProps) {
  const brand = resolveBrand(name);
  const candidates = buildCandidates(brand, domain);
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    setIdx(0);
  }, [name, domain]);

  const bgColor = brand?.color ?? pickSubColor(color, id);
  const monogram =
    brand?.monogram ??
    (name.trim().slice(0, 2).toUpperCase() || 'S');
  const sizeCls = SIZE_CLASSES[size];
  const current = candidates[idx];

  if (current) {
    const isSimple = current.mode === 'simple';
    const isPng = current.mode === 'png';
    return (
      <div
        className={`relative flex shrink-0 items-center justify-center overflow-hidden shadow-sm ring-1 ring-black/10 dark:ring-white/15 ${sizeCls} ${className}`}
        style={{
          backgroundColor: isSimple ? bgColor : isPng ? 'rgba(255,255,255,0.96)' : '#FFFFFF',
        }}
      >
        <img
          src={current.url}
          alt={name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setIdx((prev) => prev + 1)}
          className={isSimple ? 'h-[60%] w-[60%] object-contain' : 'h-[72%] w-[72%] object-contain'}
        />
      </div>
    );
  }

  return (
    <div
      className={`flex shrink-0 items-center justify-center font-bold tracking-tight text-white shadow-sm ring-1 ring-black/10 dark:ring-white/15 ${sizeCls} ${className}`}
      style={{ backgroundColor: bgColor }}
      aria-label={name}
    >
      {monogram}
    </div>
  );
}
