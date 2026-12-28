import { useState } from 'react';
import { pickSubColor } from '../lib/format';

interface BrandMeta {
  domain: string;
  color: string;
  monogram: string;
}

const BRAND_RULES: Array<{ match: RegExp; meta: BrandMeta }> = [
  { match: /netflix/i, meta: { domain: 'netflix.com', color: '#E50914', monogram: 'N' } },
  { match: /spotify/i, meta: { domain: 'spotify.com', color: '#1DB954', monogram: 'S' } },
  { match: /icloud/i, meta: { domain: 'icloud.com', color: '#38BDF8', monogram: 'iC' } },
  { match: /apple/i, meta: { domain: 'apple.com', color: '#111827', monogram: 'AP' } },
  { match: /youtube/i, meta: { domain: 'youtube.com', color: '#FF0000', monogram: 'YT' } },
  { match: /disney/i, meta: { domain: 'disneyplus.com', color: '#113CCF', monogram: 'D+' } },
  { match: /amazon|prime/i, meta: { domain: 'amazon.com', color: '#FF9900', monogram: 'a' } },
  { match: /chatgpt|openai/i, meta: { domain: 'chatgpt.com', color: '#10A37F', monogram: 'AI' } },
  { match: /claude|anthropic/i, meta: { domain: 'claude.ai', color: '#D97757', monogram: 'CL' } },
  { match: /hbo|max\b/i, meta: { domain: 'max.com', color: '#002BE7', monogram: 'M' } },
  { match: /github/i, meta: { domain: 'github.com', color: '#24292F', monogram: 'GH' } },
  { match: /google|gemini/i, meta: { domain: 'google.com', color: '#4285F4', monogram: 'G' } },
  { match: /microsoft|office|365/i, meta: { domain: 'microsoft.com', color: '#00A4EF', monogram: 'MS' } },
  { match: /xbox/i, meta: { domain: 'xbox.com', color: '#107C10', monogram: 'XB' } },
  { match: /playstation|psn|ps plus/i, meta: { domain: 'playstation.com', color: '#003791', monogram: 'PS' } },
  { match: /nintendo/i, meta: { domain: 'nintendo.com', color: '#E60012', monogram: 'N' } },
  { match: /notion/i, meta: { domain: 'notion.so', color: '#111827', monogram: 'N' } },
  { match: /figma/i, meta: { domain: 'figma.com', color: '#F24E1E', monogram: 'F' } },
  { match: /adobe/i, meta: { domain: 'adobe.com', color: '#FF0000', monogram: 'A' } },
  { match: /dropbox/i, meta: { domain: 'dropbox.com', color: '#0061FF', monogram: 'DB' } },
  { match: /slack/i, meta: { domain: 'slack.com', color: '#4A154B', monogram: 'SL' } },
  { match: /linear/i, meta: { domain: 'linear.app', color: '#5E6AD2', monogram: 'L' } },
  { match: /vercel/i, meta: { domain: 'vercel.com', color: '#111827', monogram: 'V' } },
  { match: /cursor/i, meta: { domain: 'cursor.com', color: '#18181B', monogram: 'CU' } },
  { match: /twitch/i, meta: { domain: 'twitch.tv', color: '#9146FF', monogram: 'TV' } },
  { match: /crunchyroll/i, meta: { domain: 'crunchyroll.com', color: '#F47521', monogram: 'CR' } },
  { match: /filmin/i, meta: { domain: 'filmin.es', color: '#02FFA1', monogram: 'F' } },
  { match: /dazn/i, meta: { domain: 'dazn.com', color: '#0C161C', monogram: 'DZ' } },
  { match: /movistar/i, meta: { domain: 'movistar.es', color: '#019DF4', monogram: 'M' } },
  { match: /digi/i, meta: { domain: 'digimobil.es', color: '#0055A5', monogram: 'DG' } },
  { match: /cloudflare/i, meta: { domain: 'cloudflare.com', color: '#F38020', monogram: 'CF' } },
  { match: /1password/i, meta: { domain: '1password.com', color: '#0572EC', monogram: '1P' } },
  { match: /bitwarden/i, meta: { domain: 'bitwarden.com', color: '#175DDC', monogram: 'BW' } },
  { match: /proton/i, meta: { domain: 'proton.me', color: '#6D4AFF', monogram: 'P' } },
];

export function resolveBrand(name: string): BrandMeta | null {
  for (const rule of BRAND_RULES) {
    if (rule.match.test(name)) {
      return rule.meta;
    }
  }
  return null;
}

interface BrandIconProps {
  name: string;
  id: number;
  color?: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<BrandIconProps['size']>, string> = {
  sm: 'h-7 w-7 rounded-lg text-[10px]',
  md: 'h-9 w-9 rounded-xl text-xs',
  lg: 'h-11 w-11 rounded-2xl text-sm',
};

export function BrandIcon({ name, id, color, size = 'md', className = '' }: BrandIconProps) {
  const brand = resolveBrand(name);
  const [imgFailed, setImgFailed] = useState(false);

  const bgColor = brand?.color ?? pickSubColor(color, id);
  const monogram = brand?.monogram ?? name.trim().slice(0, 2).toUpperCase();
  const faviconUrl = brand
    ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(brand.domain)}&sz=128`
    : null;

  const sizeCls = SIZE_CLASSES[size];

  if (faviconUrl && !imgFailed) {
    return (
      <div
        className={`relative flex shrink-0 items-center justify-center overflow-hidden bg-white shadow-sm ring-1 ring-black/8 dark:bg-slate-900 dark:ring-white/15 ${sizeCls} ${className}`}
      >
        <img
          src={faviconUrl}
          alt={name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-[72%] w-[72%] object-contain"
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
