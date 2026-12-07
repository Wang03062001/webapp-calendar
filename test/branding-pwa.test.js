import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile, rm } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const EXPECTED_ASSETS = [
  { file: 'finance-app-logo.png', format: 'png', width: 512, height: 512, mime: 'image/png' },
  { file: 'favicon-32.png', format: 'png', width: 32, height: 32, mime: 'image/png' },
  { file: 'icon-192.png', format: 'png', width: 192, height: 192, mime: 'image/png' },
  { file: 'icon-512.png', format: 'png', width: 512, height: 512, mime: 'image/png' },
  { file: 'apple-touch-icon.png', format: 'png', width: 180, height: 180, colorType: 2, mime: 'image/png' },
  { file: 'icon-maskable-192.png', format: 'png', width: 192, height: 192, colorType: 2, mime: 'image/png' },
  { file: 'icon-maskable-512.png', format: 'png', width: 512, height: 512, colorType: 2, mime: 'image/png' },
];

function parsePngHeader(buf, label = 'PNG') {
  assert.ok(Buffer.isBuffer(buf), `${label}: expected Buffer`);
  assert.ok(buf.length >= 45, `${label}: buffer too small (${buf.length} bytes)`);
  assert.equal(buf.subarray(0, 8).equals(PNG_SIGNATURE), true, `${label}: invalid PNG signature`);
  const ihdrLength = buf.readUInt32BE(8);
  assert.equal(ihdrLength, 13, `${label}: unexpected IHDR length ${ihdrLength}`);
  assert.equal(buf.toString('ascii', 12, 16), 'IHDR', `${label}: first chunk must be IHDR`);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  assert.ok(width > 0 && height > 0, `${label}: invalid PNG dimensions ${width}x${height}`);

  let offset = 8;
  let sawIdat = false;
  let sawIend = false;
  let hasTrns = false;
  while (offset + 12 <= buf.length) {
    const chunkLength = buf.readUInt32BE(offset);
    const chunkType = buf.toString('ascii', offset + 4, offset + 8);
    const nextOffset = offset + 12 + chunkLength;
    assert.ok(nextOffset <= buf.length, `${label}: truncated PNG chunk ${chunkType}`);
    if (chunkType === 'IDAT') sawIdat = true;
    if (chunkType === 'tRNS') hasTrns = true;
    offset = nextOffset;
    if (chunkType === 'IEND') {
      assert.equal(chunkLength, 0, `${label}: IEND chunk must be empty`);
      sawIend = true;
      break;
    }
  }
  assert.equal(sawIdat, true, `${label}: missing IDAT chunk`);
  assert.equal(sawIend, true, `${label}: missing IEND chunk`);
  assert.equal(offset, buf.length, `${label}: trailing bytes after IEND`);
  return { width, height, bitDepth, colorType, hasTrns };
}

function parseHtmlTags(html, tagName) {
  const tags = [];
  const tagRe = new RegExp(`<${tagName}\\b([^>]*)>`, 'gi');
  let match;
  while ((match = tagRe.exec(html)) !== null) {
    const rawAttrs = match[1];
    const attrs = {};
    const attrRe = /([a-zA-Z0-9:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|((?:[^\s"'=<>`]|\/(?!\s*>))+)))?/g;
    let attrMatch;
    while ((attrMatch = attrRe.exec(rawAttrs)) !== null) {
      const key = attrMatch[1].toLowerCase();
      attrs[key] = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';
    }
    tags.push(attrs);
  }
  return tags;
}

async function startServer(t) {
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    await new Promise((resolve) => {
      const forceTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, 2000);
      forceTimer.unref();
      child.once('close', () => {
        clearTimeout(forceTimer);
        resolve();
      });
      child.kill('SIGTERM');
    });
  });

  const port = await new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for server.mjs to listen.\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, 5000);
    timer.unref();

    const onData = (chunk) => {
      stdout += chunk.toString('utf8');
      const match = stdout.match(/listening on port (\d+)/);
      if (match) {
        clearTimeout(timer);
        cleanup();
        child.stdout.resume();
        child.stderr.resume();
        resolve(Number(match[1]));
      }
    };
    const onErr = (chunk) => {
      stderr += chunk.toString('utf8');
    };
    const onExit = (code, signal) => {
      clearTimeout(timer);
      cleanup();
      reject(new Error(`server.mjs exited before listening (code=${code}, signal=${signal}).\nstdout: ${stdout}\nstderr: ${stderr}`));
    };
    const onError = (err) => {
      clearTimeout(timer);
      cleanup();
      reject(err);
    };
    function cleanup() {
      child.stdout.off('data', onData);
      child.stderr.off('data', onErr);
      child.off('exit', onExit);
      child.off('error', onError);
    }

    child.stdout.on('data', onData);
    child.stderr.on('data', onErr);
    child.once('exit', onExit);
    child.once('error', onError);
  });

  return port;
}

test('public/assets binary headers, dimensions, and opaque RGB formats are valid', async () => {
  for (const spec of EXPECTED_ASSETS) {
    const filePath = path.join(root, 'public', 'assets', spec.file);
    const bytes = await readFile(filePath);
    const info = parsePngHeader(bytes, spec.file);
    assert.equal(info.width, spec.width, `${spec.file}: expected width ${spec.width}`);
    assert.equal(info.height, spec.height, `${spec.file}: expected height ${spec.height}`);
    if (spec.colorType !== undefined) {
      assert.equal(info.colorType, spec.colorType, `${spec.file}: expected PNG colorType ${spec.colorType} (opaque RGB)`);
      assert.equal(info.hasTrns, false, `${spec.file}: opaque RGB icon must not contain tRNS transparency`);
    }
  }
});

test('manifest.webmanifest metadata and icon files match PWA requirements', async () => {
  const manifestPath = path.join(root, 'manifest.webmanifest');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));

  assert.equal(manifest.id, './');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.display, 'standalone');
  assert.equal(typeof manifest.name, 'string');
  assert.ok(manifest.name.trim().length > 0, 'manifest.name must be non-empty');
  assert.equal(typeof manifest.short_name, 'string');
  assert.ok(manifest.short_name.trim().length > 0, 'manifest.short_name must be non-empty');
  assert.equal(manifest.theme_color, '#078f73');
  assert.equal(typeof manifest.background_color, 'string');
  assert.ok(manifest.background_color.trim().length > 0, 'manifest.background_color must be non-empty');
  assert.ok(Array.isArray(manifest.icons), 'manifest.icons must be an array');

  const requiredIcons = [
    { purpose: 'any', sizes: '192x192', width: 192, height: 192 },
    { purpose: 'any', sizes: '512x512', width: 512, height: 512 },
    { purpose: 'maskable', sizes: '192x192', width: 192, height: 192 },
    { purpose: 'maskable', sizes: '512x512', width: 512, height: 512 },
  ];

  for (const req of requiredIcons) {
    const entry = manifest.icons.find(
      (icon) => icon.purpose === req.purpose && icon.sizes === req.sizes
    );
    assert.ok(entry, `manifest.icons missing purpose=${req.purpose} sizes=${req.sizes}`);
    assert.equal(entry.type, 'image/png', `${entry.src}: expected type image/png`);
    assert.ok(typeof entry.src === 'string' && entry.src.startsWith('./'), `${entry.src}: expected ./ relative src`);
    const resolved = path.resolve(root, entry.src);
    assert.ok(resolved.startsWith(root + path.sep), `${entry.src}: path escapes repo root`);
    const png = parsePngHeader(await readFile(resolved), entry.src);
    assert.equal(png.width, req.width, `${entry.src}: pixel width mismatch`);
    assert.equal(png.height, req.height, `${entry.src}: pixel height mismatch`);
    if (req.purpose === 'maskable') {
      assert.equal(png.colorType, 2, `${entry.src}: maskable PNG must be opaque RGB (colorType 2)`);
    }
  }
});

test('index.html and src/app.js use relative branding and home-screen references', async () => {
  const [html, appJs] = await Promise.all([
    readFile(path.join(root, 'index.html'), 'utf8'),
    readFile(path.join(root, 'src', 'app.js'), 'utf8'),
  ]);

  const links = parseHtmlTags(html, 'link');
  const metas = parseHtmlTags(html, 'meta');

  const hasLink = (predicate, description) => {
    assert.ok(links.some(predicate), `index.html missing <link>: ${description}`);
  };
  const hasMeta = (name, validate, description) => {
    const found = metas.find((m) => m.name === name);
    assert.ok(found, `index.html missing <meta name="${name}">`);
    assert.ok(validate(found.content), `index.html <meta name="${name}"> invalid: ${description}`);
  };

  hasLink((l) => l.rel === 'manifest' && l.href === './manifest.webmanifest', 'manifest ./manifest.webmanifest');
  hasLink(
    (l) => l.rel === 'apple-touch-icon' && l.href === './public/assets/apple-touch-icon.png' && l.sizes === '180x180',
    'apple-touch-icon 180x180'
  );
  hasLink(
    (l) => l.rel === 'icon' && l.href === './public/assets/favicon-32.png' && l.sizes === '32x32',
    'favicon-32.png 32x32'
  );
  hasLink(
    (l) => l.rel === 'icon' && l.href === './public/assets/icon-192.png' && l.sizes === '192x192',
    'icon-192.png 192x192'
  );
  hasLink(
    (l) => l.rel === 'icon' && l.href === './public/assets/finance-app-logo.png' && l.type === 'image/png' && l.sizes === '512x512',
    'finance-app-logo.png 512x512'
  );

  hasMeta('apple-mobile-web-app-capable', (c) => c === 'yes', 'expected content="yes"');
  hasMeta('apple-mobile-web-app-title', (c) => typeof c === 'string' && c.trim().length > 0, 'expected non-empty title');
  hasMeta('theme-color', (c) => c === '#078f73', 'expected #078f73');

  assert.equal(html.includes('href="/public/assets/'), false, 'index.html must not use root-absolute /public/assets/ paths');
  assert.equal(html.includes('href="/manifest.webmanifest"'), false, 'index.html must not use root-absolute /manifest.webmanifest');

  const imgs = parseHtmlTags(appJs, 'img');
  const brandImg = imgs.find(
    (img) => img.src === './public/assets/finance-app-logo.png' && (img.class || '').split(/\s+/).includes('brand-logo')
  );
  assert.ok(brandImg, 'src/app.js must render <img class="brand-logo" src="./public/assets/finance-app-logo.png">');
  assert.equal(appJs.includes('src="/public/assets/'), false, 'src/app.js must not use root-absolute /public/assets/ src');
});

test('server.mjs serves manifest and all branding assets while blocking non-allowlisted paths', async (t) => {
  const port = await startServer(t);
  const baseUrl = `http://127.0.0.1:${port}`;

  const manifestExpected = await readFile(path.join(root, 'manifest.webmanifest'));
  const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
  assert.equal(manifestRes.status, 200);
  const manifestType = (manifestRes.headers.get('content-type') || '').split(';')[0].trim();
  assert.equal(manifestType, 'application/manifest+json');
  assert.equal(manifestRes.headers.get('cache-control'), 'no-cache');
  assert.equal(manifestRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(Buffer.from(await manifestRes.arrayBuffer()).equals(manifestExpected), true, 'served manifest body differs from disk');

  for (const asset of EXPECTED_ASSETS) {
    const urlPath = `/public/assets/${asset.file}`;
    const expectedBody = await readFile(path.join(root, 'public', 'assets', asset.file));
    const res = await fetch(`${baseUrl}${urlPath}`);
    assert.equal(res.status, 200, `GET ${urlPath} expected 200`);
    const contentType = (res.headers.get('content-type') || '').split(';')[0].trim();
    assert.equal(contentType, asset.mime, `GET ${urlPath} expected Content-Type ${asset.mime}`);
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    const actualBody = Buffer.from(await res.arrayBuffer());
    assert.equal(actualBody.equals(expectedBody), true, `GET ${urlPath} body must match disk bytes`);
  }

  for (const blockedPath of ['/package.json', '/.agents/skills/modern-web-guidance/SKILL.md', '/public/assets/finance-app-logo.webp']) {
    const res = await fetch(`${baseUrl}${blockedPath}`);
    assert.equal(res.status, 404, `GET ${blockedPath} must return 404`);
    await res.arrayBuffer();
  }
});

test('build.mjs outputs manifest and all branding assets to dist/ without internal directories', async () => {
  const distDir = path.join(root, 'dist');
  await rm(distDir, { recursive: true, force: true });
  await execFileAsync(process.execPath, ['build.mjs'], { cwd: root });

  const [srcManifest, distManifest] = await Promise.all([
    readFile(path.join(root, 'manifest.webmanifest')),
    readFile(path.join(distDir, 'manifest.webmanifest')),
  ]);
  assert.equal(distManifest.equals(srcManifest), true, 'dist/manifest.webmanifest must match source');

  for (const asset of EXPECTED_ASSETS) {
    const [srcBytes, distBytes] = await Promise.all([
      readFile(path.join(root, 'public', 'assets', asset.file)),
      readFile(path.join(distDir, 'public', 'assets', asset.file)),
    ]);
    assert.equal(distBytes.equals(srcBytes), true, `dist/public/assets/${asset.file} must match source`);
  }

  for (const excluded of ['.agents', 'docs', 'test', 'supabase', 'scripts']) {
    await assert.rejects(
      () => access(path.join(distDir, excluded)),
      { code: 'ENOENT' },
      `dist/${excluded} must not exist`
    );
  }
});
