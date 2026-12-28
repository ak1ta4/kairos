import { useEffect, useState } from 'react';
import { Code2, Folder, Globe, Server } from 'lucide-react';

const ICON_SLUGS: ReadonlyArray<{ match: RegExp; slug: string }> = [
  { match: /jellyfin/i, slug: 'jellyfin' },
  { match: /seerr/i, slug: 'jellyseerr' },
  { match: /immich/i, slug: 'immich' },
  { match: /radarr/i, slug: 'radarr' },
  { match: /sonarr/i, slug: 'sonarr' },
  { match: /prowlarr/i, slug: 'prowlarr' },
  { match: /syncthing/i, slug: 'syncthing' },
  { match: /vaultwarden/i, slug: 'vaultwarden' },
  { match: /obsidian/i, slug: 'obsidian' },
  { match: /adguard/i, slug: 'adguard-home' },
  { match: /tailscale/i, slug: 'tailscale' },
  { match: /wazuh/i, slug: 'wazuh' },
  { match: /beszel/i, slug: 'beszel' },
  { match: /dozzle/i, slug: 'dozzle' },
];

function resolveSlug(name: string): string | null {
  for (const entry of ICON_SLUGS) {
    if (entry.match.test(name)) return entry.slug;
  }
  return null;
}

interface ServiceIconProps {
  name: string;
  size?: number;
  className?: string;
}

export function ServiceIcon({ name, size = 30, className = '' }: ServiceIconProps) {
  const slug = resolveSlug(name);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [slug]);

  if (slug && !failed) {
    return (
      <img
        src={`https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/png/${slug}.png`}
        alt={name}
        width={size}
        height={size}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`shrink-0 object-contain ${className}`}
        style={{ width: size, height: size }}
      />
    );
  }

  const iconSize = Math.round(size * 0.72);
  const iconStyle = { width: iconSize, height: iconSize };

  if (/carpeta|red|smb|nas|disco|files/i.test(name)) {
    return (
      <Folder
        className={`shrink-0 text-[var(--accent)] ${className}`}
        style={iconStyle}
        aria-hidden="true"
      />
    );
  }

  if (/t3\s*code|code|ide|editor/i.test(name)) {
    return (
      <Code2
        className={`shrink-0 text-[var(--accent)] ${className}`}
        style={iconStyle}
        aria-hidden="true"
      />
    );
  }

  if (/server|homelab|panel/i.test(name)) {
    return (
      <Server
        className={`shrink-0 text-[var(--accent)] ${className}`}
        style={iconStyle}
        aria-hidden="true"
      />
    );
  }

  return (
    <Globe
      className={`shrink-0 text-[var(--accent)] ${className}`}
      style={iconStyle}
      aria-hidden="true"
    />
  );
}
