import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createApp } from '../app.js';
import { PUBLIC_ENTRY_HEADER, PUBLIC_ENTRY_MARKER } from '../auth.js';

const FAKE_ADMIN = { username: 'fake-admin', password: 'FakeAdminPassword123!' };

type RequestApp = {
  request: (input: string, init?: RequestInit) => Response | Promise<Response>;
};

async function jsonRequest(
  app: RequestApp,
  urlPath: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
) {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await app.request(urlPath, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // respuesta de texto plano
  }
  return { res, data, text };
}

function createFixture() {
  const base = mkdtempSync(path.join(tmpdir(), 'kairos-private-files-'));
  const rootDir = path.join(base, 'datos');
  const dataDir = path.join(rootDir, 'privado-datos');
  const dirs = [
    rootDir,
    dataDir,
    path.join(rootDir, 'docs'),
    path.join(rootDir, 'kairos'),
    path.join(rootDir, 'copias'),
    path.join(rootDir, 'snapshots'),
    path.join(rootDir, 'carpeta-mixta'),
    path.join(rootDir, 'docs-normal'),
  ];
  for (const dir of dirs) mkdirSync(dir, { recursive: true });

  const files: Record<string, string> = {
    'publico.txt': 'contenido publico ficticio',
    'mover.txt': 'archivo movible ficticio',
    'temporal.txt': 'archivo temporal ficticio',
    'docs/nota.md': 'nota publica ficticia',
    'docs/ok.txt': 'ok ficticio',
    'docs/.env': 'fake-env-docs-secret',
    'docs/ssh_ed25519': 'fake-ssh-key-docs-secret',
    '.env': 'fake-env-secret',
    '.env.local': 'fake-env-local-secret',
    '.env.production': 'fake-env-production-secret',
    '.env.example': 'fake-env-example-secret',
    ssh_ed25519: 'fake-ssh-private-key-secret',
    'kairos/kairos.sqlite': 'fake-sqlite-private-secret',
    'copias/backup.sqlite': 'fake-backup-secret',
    'snapshots/snap.sqlite': 'fake-snapshot-secret',
    'privado-datos/secret.sqlite': 'fake-datadir-secret',
    'carpeta-mixta/.env': 'fake-nested-env-secret',
    'carpeta-mixta/visible.txt': 'visible ficticio',
    'docs-normal/leeme.txt': 'leeme ficticio',
  };
  for (const [rel, content] of Object.entries(files)) {
    writeFileSync(path.join(rootDir, rel), content, 'utf8');
  }

  symlinkSync(path.join(rootDir, '.env'), path.join(rootDir, 'enlace-env'));
  symlinkSync(path.join(rootDir, 'ssh_ed25519'), path.join(rootDir, 'enlace-ssh'));
  symlinkSync(path.join(rootDir, 'kairos'), path.join(rootDir, 'enlace-kairos'));
  symlinkSync(dataDir, path.join(rootDir, 'enlace-datos'));
  symlinkSync(path.join(rootDir, 'publico.txt'), path.join(rootDir, 'enlace-publico'));

  const previousDataDir = process.env.DATA_DIR;
  process.env.DATA_DIR = dataDir;

  const { app, db } = createApp({
    dbPath: ':memory:',
    seedAdmin: FAKE_ADMIN,
    files: {
      roots: [
        {
          id: 'datos',
          device: 'homelab',
          label: 'Datos ficticios',
          basePath: rootDir,
          readonly: false,
        },
      ],
    },
  });

  return {
    app,
    db,
    rootDir,
    dataDir,
    restoreEnv: () => {
      if (previousDataDir === undefined) delete process.env.DATA_DIR;
      else process.env.DATA_DIR = previousDataDir;
    },
    cleanup: () => {
      db.close();
      if (previousDataDir === undefined) delete process.env.DATA_DIR;
      else process.env.DATA_DIR = previousDataDir;
      rmSync(base, { recursive: true, force: true });
    },
  };
}

async function login(app: RequestApp): Promise<string> {
  const res = await jsonRequest(app, '/api/auth/login', {
    method: 'POST',
    body: FAKE_ADMIN,
  });
  assert.equal(res.res.status, 200);
  return (res.data as { token: string }).token;
}

describe('File manager private path protection', () => {
  it('hides private directories, env files, ssh keys and symlinks from list and search', async () => {
    const fixture = createFixture();
    try {
      const token = await login(fixture.app);

      const listed = await jsonRequest(fixture.app, '/api/files/list?root=datos&sort=name', {
        token,
      });
      assert.equal(listed.res.status, 200);
      const names = (listed.data as { entries: Array<{ name: string }> }).entries.map(
        (entry) => entry.name
      );
      assert.ok(names.includes('publico.txt'));
      assert.ok(names.includes('docs'));
      assert.ok(names.includes('docs-normal'));
      for (const hidden of [
        'kairos',
        'copias',
        'snapshots',
        'privado-datos',
        '.env',
        '.env.local',
        '.env.production',
        '.env.example',
        'ssh_ed25519',
        'enlace-env',
        'enlace-ssh',
        'enlace-kairos',
        'enlace-datos',
      ]) {
        assert.equal(names.includes(hidden), false, `${hidden} no debe listarse`);
      }

      const docsList = await jsonRequest(fixture.app, '/api/files/list?root=datos&path=docs', {
        token,
      });
      assert.equal(docsList.res.status, 200);
      const docNames = (docsList.data as { entries: Array<{ name: string }> }).entries.map(
        (entry) => entry.name
      );
      assert.ok(docNames.includes('nota.md'));
      assert.ok(docNames.includes('ok.txt'));
      assert.equal(docNames.includes('.env'), false);
      assert.equal(docNames.includes('ssh_ed25519'), false);

      for (const query of ['env', 'ssh', 'sqlite', 'backup', 'snapshot', 'secret']) {
        const search = await jsonRequest(
          fixture.app,
          `/api/files/search?root=datos&q=${encodeURIComponent(query)}`,
          { token }
        );
        assert.equal(search.res.status, 200);
        const hits = (search.data as { entries: Array<{ path: string }> }).entries;
        assert.equal(hits.length, 0, `la búsqueda ${query} no debe exponer rutas privadas`);
      }

      const searchNormal = await jsonRequest(fixture.app, '/api/files/search?root=datos&q=nota', {
        token,
      });
      assert.equal(searchNormal.res.status, 200);
      const normalHits = (searchNormal.data as { entries: Array<{ path: string }> }).entries;
      assert.equal(normalHits.length, 1);
      assert.equal(normalHits[0].path, 'docs/nota.md');
    } finally {
      fixture.cleanup();
    }
  });

  it('denies listing, reading and editing private paths directly and through symlinks', async () => {
    const fixture = createFixture();
    try {
      const token = await login(fixture.app);

      const deniedListPaths = [
        'kairos',
        'copias',
        'snapshots',
        'privado-datos',
        'docs/.env',
        'enlace-kairos',
        'enlace-datos',
      ];
      for (const rel of deniedListPaths) {
        const listed = await jsonRequest(
          fixture.app,
          `/api/files/list?root=datos&path=${encodeURIComponent(rel)}`,
          { token }
        );
        assert.equal(listed.res.status, 403, `list ${rel}`);
      }

      const deniedReadPaths = [
        '.env',
        '.env.local',
        '.env.production',
        '.env.example',
        'ssh_ed25519',
        'kairos/kairos.sqlite',
        'copias/backup.sqlite',
        'snapshots/snap.sqlite',
        'privado-datos/secret.sqlite',
        'docs/.env',
        'docs/ssh_ed25519',
        'enlace-env',
        'enlace-ssh',
        'enlace-kairos',
        'enlace-datos',
      ];
      for (const rel of deniedReadPaths) {
        const raw = await fixture.app.request(
          `/api/files/raw?root=datos&path=${encodeURIComponent(rel)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        assert.equal(raw.status, 403, `raw ${rel}`);
        assert.doesNotMatch(await raw.text(), /fake-.*secret/);

        const text = await jsonRequest(
          fixture.app,
          `/api/files/text?root=datos&path=${encodeURIComponent(rel)}`,
          { token }
        );
        assert.equal(text.res.status, 403, `text ${rel}`);
        assert.doesNotMatch(text.text, /fake-.*secret/);
      }

      // Flujos normales, incluido un symlink interno a un archivo público
      const normalText = await jsonRequest(
        fixture.app,
        '/api/files/text?root=datos&path=docs/nota.md',
        { token }
      );
      assert.equal(normalText.res.status, 200);
      assert.equal((normalText.data as { content: string }).content, 'nota publica ficticia');

      const symlinkPublic = await jsonRequest(
        fixture.app,
        '/api/files/text?root=datos&path=enlace-publico',
        { token }
      );
      assert.equal(symlinkPublic.res.status, 200);
      assert.equal((symlinkPublic.data as { content: string }).content, 'contenido publico ficticio');

      for (const name of ['.env', '.env.local', 'ssh_ed25519', 'kairos', 'copias']) {
        const mkdir = await jsonRequest(fixture.app, '/api/files/mkdir', {
          method: 'POST',
          token,
          body: { root: 'datos', path: '', name },
        });
        assert.equal(mkdir.res.status, 403, `mkdir ${name}`);
      }

      const mkdirInsidePrivate = await jsonRequest(fixture.app, '/api/files/mkdir', {
        method: 'POST',
        token,
        body: { root: 'datos', path: 'kairos', name: 'intento' },
      });
      assert.equal(mkdirInsidePrivate.res.status, 403);

      for (const filename of ['.env', '.env.production', 'ssh_ed25519']) {
        const form = new FormData();
        form.append('file', new File(['intento ficticio'], filename));
        const upload = await fixture.app.request('/api/files/upload?root=datos&path=', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: form,
        });
        assert.equal(upload.status, 403, `upload ${filename}`);
      }

      const uploadInsidePrivate = new FormData();
      uploadInsidePrivate.append('file', new File(['intento ficticio'], 'normal.txt'));
      const uploadPrivate = await fixture.app.request(
        '/api/files/upload?root=datos&path=kairos',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: uploadInsidePrivate,
        }
      );
      assert.equal(uploadPrivate.status, 403);

      const uploadNormal = new FormData();
      uploadNormal.append('file', new File(['subida valida ficticia'], 'nuevo.txt'));
      const uploadOk = await fixture.app.request('/api/files/upload?root=datos&path=docs', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: uploadNormal,
      });
      assert.equal(uploadOk.status, 201);
      assert.ok(existsSync(path.join(fixture.rootDir, 'docs', 'nuevo.txt')));
    } finally {
      fixture.cleanup();
    }
  });

  it('blocks rename and delete of private paths, symlinks and directories containing protected entries', async () => {
    const fixture = createFixture();
    try {
      const token = await login(fixture.app);

      const renameCases: Array<{ path: string; new_name: string; expected?: number }> = [
        { path: '.env', new_name: 'renombrado.txt' },
        { path: 'publico.txt', new_name: '.env' },
        { path: 'publico.txt', new_name: '.env.local' },
        { path: 'publico.txt', new_name: 'ssh_ed25519' },
        { path: 'docs', new_name: 'copias' },
        { path: 'kairos', new_name: 'kairos-renombrado' },
        { path: 'copias', new_name: 'copias-renombrado' },
        { path: 'snapshots', new_name: 'snapshots-renombrado' },
        { path: 'privado-datos', new_name: 'privado-renombrado' },
        { path: 'carpeta-mixta', new_name: 'carpeta-mixta-2' },
        { path: 'docs', new_name: 'docs-2' },
        { path: 'enlace-env', new_name: 'enlace-renombrado' },
        { path: 'enlace-kairos', new_name: 'enlace-renombrado-2' },
        { path: 'enlace-datos', new_name: 'enlace-renombrado-3' },
      ];
      for (const item of renameCases) {
        const res = await jsonRequest(fixture.app, '/api/files/rename', {
          method: 'POST',
          token,
          body: { root: 'datos', path: item.path, new_name: item.new_name },
        });
        assert.equal(res.res.status, item.expected ?? 403, `rename ${item.path} -> ${item.new_name}`);
      }

      assert.ok(existsSync(path.join(fixture.rootDir, '.env')));
      assert.ok(existsSync(path.join(fixture.rootDir, 'publico.txt')));
      assert.ok(existsSync(path.join(fixture.rootDir, 'carpeta-mixta', '.env')));
      assert.ok(existsSync(path.join(fixture.rootDir, 'kairos', 'kairos.sqlite')));
      assert.ok(existsSync(path.join(fixture.rootDir, 'privado-datos', 'secret.sqlite')));

      const renameOk = await jsonRequest(fixture.app, '/api/files/rename', {
        method: 'POST',
        token,
        body: { root: 'datos', path: 'mover.txt', new_name: 'movido.txt' },
      });
      assert.equal(renameOk.res.status, 200);
      assert.ok(existsSync(path.join(fixture.rootDir, 'movido.txt')));
      assert.equal(existsSync(path.join(fixture.rootDir, 'mover.txt')), false);

      const deleteCases = [
        '.env',
        '.env.local',
        'ssh_ed25519',
        'kairos',
        'copias',
        'snapshots',
        'privado-datos',
        'carpeta-mixta',
        'docs',
        'enlace-env',
        'enlace-ssh',
        'enlace-kairos',
        'enlace-datos',
      ];
      for (const rel of deleteCases) {
        const res = await jsonRequest(
          fixture.app,
          `/api/files/item?root=datos&path=${encodeURIComponent(rel)}`,
          { method: 'DELETE', token }
        );
        assert.equal(res.res.status, 403, `delete ${rel}`);
      }
      assert.ok(existsSync(path.join(fixture.rootDir, '.env')));
      assert.ok(existsSync(path.join(fixture.rootDir, 'kairos', 'kairos.sqlite')));
      assert.ok(existsSync(path.join(fixture.rootDir, 'carpeta-mixta', '.env')));
      assert.ok(existsSync(path.join(fixture.rootDir, 'enlace-kairos')));

      const deleteOk = await jsonRequest(fixture.app, '/api/files/item?root=datos&path=temporal.txt', {
        method: 'DELETE',
        token,
      });
      assert.equal(deleteOk.res.status, 200);
      assert.equal(existsSync(path.join(fixture.rootDir, 'temporal.txt')), false);

      const deleteDirOk = await jsonRequest(
        fixture.app,
        '/api/files/item?root=datos&path=docs-normal',
        { method: 'DELETE', token }
      );
      assert.equal(deleteDirOk.res.status, 200);
      assert.equal(existsSync(path.join(fixture.rootDir, 'docs-normal')), false);
    } finally {
      fixture.cleanup();
    }
  });
});

describe('File manager video streaming and HEAD support', () => {
  it('supports HEAD /api/files/raw and issues scoped direct/transcode video stream tickets', async () => {
    const fixture = createFixture();
    try {
      const token = await login(fixture.app);
      const mp4Path = path.join(fixture.rootDir, 'docs', 'clip.mp4');
      const mkvPath = path.join(fixture.rootDir, 'docs', 'clip.mkv');
      const oddWebmPath = path.join(fixture.rootDir, 'docs', 'odd.webm');

      execFileSync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=160x120:d=0.5',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=0.5',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-shortest',
        mp4Path,
      ], { stdio: 'ignore' });

      execFileSync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=160x120:d=0.5',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=0.5',
        '-c:v',
        'mpeg4',
        '-c:a',
        'libmp3lame',
        '-shortest',
        mkvPath,
      ], { stdio: 'ignore' });

      execFileSync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=green:s=161x121:d=0.4',
        '-c:v',
        'libvpx',
        '-an',
        oddWebmPath,
      ], { stdio: 'ignore' });

      // HEAD /api/files/raw returns headers without body
      const headRaw = await fixture.app.request('/api/files/raw?root=datos&path=docs%2Fclip.mp4', {
        method: 'HEAD',
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(headRaw.status, 200);
      assert.equal(headRaw.headers.get('accept-ranges'), 'bytes');
      assert.ok(Number(headRaw.headers.get('content-length')) > 0);
      assert.equal((await headRaw.arrayBuffer()).byteLength, 0);

      // Auth & validation on stream-ticket
      const unauth = await jsonRequest(fixture.app, '/api/files/stream-ticket', {
        method: 'POST',
        body: { root: 'datos', path: 'docs/clip.mp4' },
      });
      assert.equal(unauth.res.status, 401);

      const nonVideo = await jsonRequest(fixture.app, '/api/files/stream-ticket', {
        method: 'POST',
        token,
        body: { root: 'datos', path: 'docs/nota.md' },
      });
      assert.equal(nonVideo.res.status, 400);

      const privateTicket = await jsonRequest(fixture.app, '/api/files/stream-ticket', {
        method: 'POST',
        token,
        body: { root: 'datos', path: '.env' },
      });
      assert.equal(privateTicket.res.status, 403);

      // Direct MP4 ticket works without Authorization header and supports Range 206
      const mp4Ticket = await jsonRequest(fixture.app, '/api/files/stream-ticket', {
        method: 'POST',
        token,
        body: { root: 'datos', path: 'docs/clip.mp4' },
      });
      assert.equal(mp4Ticket.res.status, 200);
      const mp4Data = mp4Ticket.data as { ticket: string; stream_path: string; mode: string };
      assert.equal(mp4Data.mode, 'direct');
      assert.ok(mp4Data.stream_path.endsWith('.mp4'));

      const directHead = await fixture.app.request(mp4Data.stream_path, { method: 'HEAD' });
      assert.equal(directHead.status, 200);
      assert.equal(directHead.headers.get('accept-ranges'), 'bytes');

      const directRange = await fixture.app.request(mp4Data.stream_path, {
        headers: { Range: 'bytes=0-31' },
      });
      assert.equal(directRange.status, 206);
      assert.equal((await directRange.arrayBuffer()).byteLength, 32);

      // Public entry header is rejected with 403
      const blockedPublic = await fixture.app.request(mp4Data.stream_path, {
        headers: { [PUBLIC_ENTRY_HEADER]: PUBLIC_ENTRY_MARKER },
      });
      assert.equal(blockedPublic.status, 403);

      // Bogus ticket is 404
      const bogus = await fixture.app.request('/api/files/stream/no-existe.mp4');
      assert.equal(bogus.status, 404);

      // MKV (mpeg4), MKV (h264+ac3), and odd-width WebM transcode/remux to Apple-native fMP4 HLS
      const mkvH264Path = path.join(fixture.rootDir, 'docs', 'clip-h264-ac3.mkv');
      execFileSync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=160x120:d=0.6',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=0.6',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'ac3',
        '-shortest',
        mkvH264Path,
      ], { stdio: 'ignore' });

      for (const relPath of ['docs/clip.mkv', 'docs/clip-h264-ac3.mkv', 'docs/odd.webm']) {
        const ticketRes = await jsonRequest(fixture.app, '/api/files/stream-ticket', {
          method: 'POST',
          token,
          body: { root: 'datos', path: relPath },
        });
        assert.equal(ticketRes.res.status, 200, relPath);
        const ticketData = ticketRes.data as { ticket: string; stream_path: string; mode: string };
        assert.equal(ticketData.mode, 'transcode', relPath);
        assert.ok(ticketData.stream_path.endsWith('/index.m3u8'), relPath);

        const headRes = await fixture.app.request(ticketData.stream_path, { method: 'HEAD' });
        assert.equal(headRes.status, 200, `HEAD ${relPath}`);
        assert.equal(headRes.headers.get('content-type'), 'application/vnd.apple.mpegurl');

        const playlistRes = await fixture.app.request(ticketData.stream_path);
        assert.equal(playlistRes.status, 200, `GET ${relPath}`);
        assert.equal(playlistRes.headers.get('content-type'), 'application/vnd.apple.mpegurl');
        const playlist = await playlistRes.text();
        assert.ok(playlist.includes('#EXTM3U'), `${relPath} missing #EXTM3U`);
        assert.ok(playlist.includes('init.mp4'), `${relPath} missing init.mp4`);
        const segMatch = /seg_\d{5}\.m4s/.exec(playlist);
        assert.ok(segMatch, `${relPath} missing .m4s segment`);

        const baseDir = ticketData.stream_path.replace(/\/index\.m3u8$/, '');
        const initRes = await fixture.app.request(`${baseDir}/init.mp4`);
        assert.equal(initRes.status, 200, `init.mp4 ${relPath}`);
        const initBuf = Buffer.from(await initRes.arrayBuffer());
        assert.ok(initBuf.includes(Buffer.from('ftyp')), `${relPath} init missing ftyp`);

        const segRangeRes = await fixture.app.request(`${baseDir}/${segMatch[0]}`, {
          headers: { Range: 'bytes=0-31' },
        });
        assert.equal(segRangeRes.status, 206, `Range seg ${relPath}`);
        assert.equal((await segRangeRes.arrayBuffer()).byteLength, 32);

        const blockedHls = await fixture.app.request(ticketData.stream_path, {
          headers: { [PUBLIC_ENTRY_HEADER]: PUBLIC_ENTRY_MARKER },
        });
        assert.equal(blockedHls.status, 403, `public blocked ${relPath}`);

        const badSeg = await fixture.app.request(`${baseDir}/evil.txt`);
        assert.equal(badSeg.status, 400, `bad segment ${relPath}`);
      }

      // force_transcode switches direct MP4 to HLS transcode mode
      const forced = await jsonRequest(fixture.app, '/api/files/stream-ticket', {
        method: 'POST',
        token,
        body: { root: 'datos', path: 'docs/clip.mp4', force_transcode: true },
      });
      assert.equal(forced.res.status, 200);
      assert.equal((forced.data as { mode: string }).mode, 'transcode');
      assert.ok((forced.data as { stream_path: string }).stream_path.endsWith('/index.m3u8'));
    } finally {
      fixture.cleanup();
    }
  });
});
