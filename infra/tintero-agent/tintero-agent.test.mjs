import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const AGENT = join(HERE, 'tintero-agent.mjs');
const WIN_INSTALLER = join(HERE, 'install-windows.ps1');
const LINUX_INSTALLER = join(HERE, 'install-linux.sh');
const README = join(HERE, 'README.md');

const productFiles = [
  AGENT,
  join(HERE, 'tintero-agent.service'),
  WIN_INSTALLER,
  LINUX_INSTALLER,
  README,
];

// Construida por partes para no dejar la URL obsoleta como literal en el repo.
const OBSOLETE_HOST = ['192', '168', '1', '46'].join('.');
const OBSOLETE_URL = `http://${OBSOLETE_HOST}:3080/tintero-agent.mjs`;

test('el paquete local no conserva la URL obsoleta ni descargas remotas', () => {
  for (const file of productFiles) {
    const content = readFileSync(file, 'utf8');
    assert.ok(!content.includes(OBSOLETE_HOST), `${file} menciona el host obsoleto`);
  }

  const win = readFileSync(WIN_INSTALLER, 'utf8');
  for (const forbidden of ['Invoke-WebRequest', 'DownloadFile', 'WebClient', 'Start-BitsTransfer', 'curl ', 'wget ']) {
    assert.ok(!win.includes(forbidden), `install-windows.ps1 usa ${forbidden}`);
  }
  assert.match(win, /Copy-Item/);
  assert.match(win, /\$PSScriptRoot/);
  assert.match(win, /tintero-agent\.mjs/);
  assert.match(win, /127\.0\.0\.1:8086\/status/);

  // Configuracion Windows: sin token en argv/CMD, env privado fuera del repo y Node --env-file.
  assert.ok(!/\[string\]\s*\$Token\b/.test(win), 'el instalador no debe recibir Token por parametro');
  assert.ok(!/set\s+TINTERO_AGENT_TOKEN=/i.test(win), 'el CMD no debe escribir el token');
  assert.match(win, /Read-Host[^\n]*-AsSecureString/);
  assert.match(win, /--env-file=/);
  assert.match(win, /Join-Path \$env:APPDATA/);
  assert.match(win, /SetAccessRuleProtection\(\$true, \$false\)/);
  assert.match(win, /WindowsIdentity\]::GetCurrent/);
  assert.ok(!/CommandLine\s+-like\s+"\*tintero-agent\.mjs\*"/i.test(win), 'no debe parar cualquier node con tintero-agent.mjs');
  assert.match(win, /CommandLine\.IndexOf\(\$AgentFile/);
  assert.match(win, /Test-Path -LiteralPath \$EnvFile/);
  const envFileCheck = win.indexOf('if (Test-Path -LiteralPath $EnvFile');
  const elseBranch = win.indexOf('} else {', envFileCheck);
  const securePrompt = win.indexOf('Read-Host');
  assert.ok(envFileCheck !== -1 && elseBranch > envFileCheck && securePrompt > elseBranch, 'solo debe pedir token si falta el archivo env');
  const aclBeforeSecret = win.indexOf('Set-PrivateUserAcl -Path $EnvFile', elseBranch);
  const writeSecret = win.indexOf('[System.IO.File]::WriteAllText($EnvFile, $envContent', elseBranch);
  assert.ok(aclBeforeSecret !== -1 && writeSecret > aclBeforeSecret, 'la ACL privada debe aplicarse antes de escribir el token');
  const elseBody = win.slice(elseBranch, win.indexOf('$agentToken =', elseBranch));
  assert.match(elseBody, /TINTERO_AGENT_TOKEN=\$plainToken/);
  assert.ok(!elseBody.includes('\\"'), 'no debe escribir comillas escapadas incompatibles con node --env-file');
  const cmdBlockStart = win.indexOf('@"\n@echo off');
  assert.ok(cmdBlockStart !== -1);
  const cmdBlockEnd = win.indexOf('"@ | Set-Content', cmdBlockStart);
  const cmdBlock = win.slice(cmdBlockStart, cmdBlockEnd);
  assert.ok(!cmdBlock.includes('TOKEN'), 'el bloque del lanzador CMD no debe contener el token');
  assert.match(cmdBlock, /node --env-file=/);

  const linux = readFileSync(LINUX_INSTALLER, 'utf8');
  for (const forbidden of ['curl ', 'wget ', 'Invoke-WebRequest', 'http://', 'https://']) {
    assert.ok(!linux.includes(forbidden), `install-linux.sh usa ${forbidden}`);
  }
  assert.match(linux, /install -m 0755/);
  assert.match(linux, /tintero-agent\.mjs/);
  assert.match(linux, /tintero-agent\.service/);
});

test('el agente mantiene el contrato de control y rechaza self-update remoto', () => {
  const source = readFileSync(AGENT, 'utf8');
  for (const endpoint of ['/status', '/start', '/stop', '/logs', '/model', '/engine']) {
    assert.ok(source.includes(`url.pathname === '${endpoint}'`), `falta endpoint ${endpoint}`);
  }
  assert.match(source, /timingSafeEqual/);

  const start = source.indexOf("url.pathname === '/self-update'");
  assert.ok(start !== -1, 'la ruta /self-update debe existir para responder 410');
  const end = source.indexOf("return sendJson(res, 404", start);
  const selfUpdateBlock = source.slice(start, end);
  assert.match(selfUpdateBlock, /sendJson\(res, 410/);
  assert.ok(!selfUpdateBlock.includes('fetch('), 'self-update no debe descargar nada');
  assert.ok(!selfUpdateBlock.includes(OBSOLETE_URL), 'self-update no debe usar la URL obsoleta');
});

test('la documentacion cubre instalacion y migracion local en Windows y Linux', () => {
  const readme = readFileSync(README, 'utf8');
  for (const topic of [
    'Contrato de control',
    'Paquete local',
    'Instalación nueva en Linux',
    'Instalación nueva en Windows 11',
    'Migración desde instalaciones existentes',
    'self-update',
    'install-windows.ps1',
    'install-linux.sh',
  ]) {
    assert.ok(readme.includes(topic), `README no documenta: ${topic}`);
  }
});

test('install-linux.sh tiene sintaxis valida y permisos de ejecucion', () => {
  const syntax = spawnSync('bash', ['-n', LINUX_INSTALLER], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr);
  const mode = statSync(LINUX_INSTALLER).mode;
  assert.ok((mode & 0o111) !== 0, 'install-linux.sh debe ser ejecutable');
});

async function freePort() {
  const srv = net.createServer();
  await new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', resolve);
  });
  const { port } = srv.address();
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

async function waitForHttp(url, headers) {
  let lastError;
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(500) });
      return res;
    } catch (err) {
      lastError = err;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  throw lastError || new Error('timeout esperando al agente');
}

test('pruebas HTTP aisladas en loopback con HOME temporal', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'tintero-agent-test-'));
  const port = await freePort();
  const token = 'token-solo-pruebas-locales';
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [AGENT], {
    env: {
      ...process.env,
      HOME: home,
      HOST: '127.0.0.1',
      PORT: String(port),
      TINTERO_AGENT_TOKEN: token,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => {
    child.kill('SIGTERM');
    rmSync(home, { recursive: true, force: true });
  });

  const unauthorized = await waitForHttp(`${base}/status`);
  assert.equal(unauthorized.status, 401);
  assert.deepEqual(await unauthorized.json(), { error: 'Unauthorized' });

  const wrongToken = await fetch(`${base}/status`, {
    headers: { Authorization: 'Bearer token-incorrecto' },
  });
  assert.equal(wrongToken.status, 401);

  const auth = { Authorization: `Bearer ${token}` };

  const logs = await fetch(`${base}/logs`, { headers: auth });
  assert.equal(logs.status, 200);
  const logsBody = await logs.json();
  assert.equal(logsBody.ok, true);
  assert.equal(typeof logsBody.os, 'string');

  const badModel = await fetch(`${base}/model`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ profile: 'invalido' }),
  });
  assert.equal(badModel.status, 400);

  const badEngine = await fetch(`${base}/engine`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ engine: 'invalido', action: 'start' }),
  });
  assert.equal(badEngine.status, 400);

  const selfUpdate = await fetch(`${base}/self-update`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: OBSOLETE_URL }),
  });
  assert.equal(selfUpdate.status, 410);
  const selfUpdateBody = await selfUpdate.json();
  assert.equal(selfUpdateBody.ok, false);
  assert.match(selfUpdateBody.error, /paquete local/i);
});
