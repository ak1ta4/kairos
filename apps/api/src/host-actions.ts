import net from 'node:net';

export interface HostActionsOptions {
  timeoutMs?: number;
}

export interface Fail2banStatusResult {
  status: string;
  recentBanLines: string[];
}

type HostActionRequest =
  | { action: 'fail2ban_status' }
  | { action: 'fail2ban_unban'; ip: string; jail: string }
  | { action: 'reboot' };

const MAX_REQUEST_BYTES = 2048;
const MAX_RESPONSE_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 6000;
const MAX_STATUS_CHARS = 16 * 1024;
const MAX_LINE_CHARS = 2048;
const JAIL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;

/** Error saneado: nunca incluye stderr, rutas internas ni detalles del helper. */
export class HostActionsError extends Error {
  readonly code: string;

  constructor(code: string) {
    super('No se pudo completar la acción local');
    this.name = 'HostActionsError';
    this.code = code;
  }
}

export function resolveHostActionsSocketPath(configured?: string): string | undefined {
  const candidate = (configured ?? process.env.KAIROS_ACTIONS_SOCKET ?? '').trim();
  return candidate || undefined;
}

export function isValidIpAddress(ip: string): boolean {
  return net.isIP(ip) !== 0;
}

export function isValidFail2banJail(jail: string): boolean {
  return JAIL_PATTERN.test(jail);
}

function parseResponse(raw: string): Record<string, unknown> {
  if (!raw) {
    throw new HostActionsError('invalid_response');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new HostActionsError('invalid_response');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HostActionsError('invalid_response');
  }
  return parsed as Record<string, unknown>;
}

function sendHostAction(
  socketPath: string,
  request: HostActionRequest,
  options: HostActionsOptions = {}
): Promise<Record<string, unknown>> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!socketPath || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return Promise.reject(new HostActionsError('invalid_request'));
  }

  let payload: Buffer;
  try {
    payload = Buffer.from(`${JSON.stringify(request)}\n`, 'utf8');
  } catch {
    return Promise.reject(new HostActionsError('invalid_request'));
  }
  if (payload.length > MAX_REQUEST_BYTES) {
    return Promise.reject(new HostActionsError('invalid_request'));
  }

  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const socket = net.createConnection({ path: socketPath });
    let settled = false;
    let buffer = Buffer.alloc(0);

    const finish = (error: HostActionsError | null, data?: Record<string, unknown>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error);
      else resolve(data ?? {});
    };

    const timer = setTimeout(() => {
      finish(new HostActionsError('timeout'));
    }, timeoutMs);

    socket.once('connect', () => {
      socket.write(payload);
    });

    socket.on('data', (chunk: Buffer) => {
      if (settled) return;
      if (buffer.length + chunk.length > MAX_RESPONSE_BYTES) {
        finish(new HostActionsError('response_too_large'));
        return;
      }
      buffer = Buffer.concat([buffer, chunk]);
      const newlineIndex = buffer.indexOf(0x0a);
      if (newlineIndex === -1) return;
      const line = buffer.subarray(0, newlineIndex).toString('utf8').trim();
      try {
        finish(null, parseResponse(line));
      } catch (error) {
        finish(error instanceof HostActionsError ? error : new HostActionsError('invalid_response'));
      }
    });

    socket.once('error', () => {
      finish(new HostActionsError('socket_error'));
    });

    socket.once('end', () => {
      if (settled) return;
      const trailing = buffer.toString('utf8').trim();
      try {
        finish(null, parseResponse(trailing));
      } catch (error) {
        finish(error instanceof HostActionsError ? error : new HostActionsError('invalid_response'));
      }
    });

    socket.once('close', () => {
      if (!settled) {
        finish(new HostActionsError('socket_closed'));
      }
    });
  });
}

export async function getFail2banStatus(
  socketPath: string,
  options: HostActionsOptions = {}
): Promise<Fail2banStatusResult> {
  const response = await sendHostAction(socketPath, { action: 'fail2ban_status' }, options);
  if (
    response.ok !== true ||
    typeof response.status !== 'string' ||
    !Array.isArray(response.recent_ban_lines) ||
    !response.recent_ban_lines.every((line): line is string => typeof line === 'string')
  ) {
    throw new HostActionsError('invalid_response');
  }

  return {
    status: response.status.slice(0, MAX_STATUS_CHARS),
    recentBanLines: response.recent_ban_lines
      .slice(-15)
      .map((line) => line.slice(0, MAX_LINE_CHARS)),
  };
}

export async function unbanFail2banIp(
  socketPath: string,
  ip: string,
  jail: string,
  options: HostActionsOptions = {}
): Promise<void> {
  if (!isValidIpAddress(ip) || !isValidFail2banJail(jail)) {
    throw new HostActionsError('invalid_request');
  }
  const response = await sendHostAction(
    socketPath,
    { action: 'fail2ban_unban', ip, jail },
    options
  );
  if (response.ok !== true) {
    throw new HostActionsError('operation_failed');
  }
}

export async function rebootHost(
  socketPath: string,
  options: HostActionsOptions = {}
): Promise<void> {
  const response = await sendHostAction(socketPath, { action: 'reboot' }, options);
  if (response.ok !== true) {
    throw new HostActionsError('operation_failed');
  }
}
