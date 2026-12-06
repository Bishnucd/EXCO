// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import Module from 'module';

const rootDir = path.resolve(__dirname, '../..');
const distMainDir = path.join(rootDir, 'dist/main');
const distSharedDir = path.join(rootDir, 'dist/shared');

// eslint-disable-next-line @typescript-eslint/no-var-requires
const moduleAlias = require('module-alias');
moduleAlias.addAliases({
  '@main': distMainDir,
  '@shared': distSharedDir,
});

const originalLoad = (Module as any)._load;
let tempUserDataDir = '';
(Module as any)._load = function (request: string) {
  if (request === 'electron') {
    return {
      app: {
        getPath: () => tempUserDataDir || os.tmpdir(),
        isPackaged: false,
        on: vi.fn(),
      },
      safeStorage: {
        isEncryptionAvailable: () => false,
        encryptString: (s: string) => Buffer.from(s, 'utf8'),
        decryptString: (b: Buffer) => b.toString('utf8'),
      },
      BrowserWindow: class {},
      ipcMain: { handle: vi.fn(), on: vi.fn() },
      shell: { openExternal: vi.fn(), showItemInFolder: vi.fn() },
    };
  }
  return originalLoad.apply(this, arguments);
};

describe('EXCO Hybrid Video Studio Service (TDD)', () => {
  let dbMod: any;
  let videoMod: any;
  let vaultMod: any;

  beforeAll(async () => {
    tempUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exco-video-test-'));
    dbMod = require(path.join(distMainDir, 'database/index.js'));
    await dbMod.initializeDatabase(tempUserDataDir);
    vaultMod = require(path.join(distMainDir, 'services/credential-vault.js'));
    videoMod = require(path.join(distMainDir, 'services/video-studio.js'));
  });

  afterAll(() => {
    try { dbMod?.closeDatabase?.(); } catch {}
    try { fs.rmSync(tempUserDataDir, { recursive: true, force: true }); } catch {}
  });

  it('rejects unsafe project IDs and invalid ComfyUI URLs', () => {
    expect(() => videoMod.assertSafeVideoProjectId('../../evil')).toThrow();
    expect(() => videoMod.assertSafeVideoProjectId('bad/id')).toThrow();
    expect(videoMod.assertSafeVideoProjectId('vid_123-abc')).toBe('vid_123-abc');

    expect(() => videoMod.validateComfyBaseUrl('file:///etc/passwd')).toThrow();
    expect(() => videoMod.validateComfyBaseUrl('ftp://127.0.0.1:8188')).toThrow();
    expect(videoMod.validateComfyBaseUrl('http://127.0.0.1:8188/')).toBe('http://127.0.0.1:8188');
  });

  it('detects available backends without exposing raw API key secrets', async () => {
    const k = dbMod.createApiKey({
      providerId: 'custom',
      keyName: 'fal-video-key',
      key: 'fal-secret-should-not-leak',
      encryptedKey: 'encrypted:stub',
    });
    const spy = vi.spyOn(vaultMod, 'getApiKey').mockImplementation(async (p: string, n: string) =>
      p === 'custom' && n === 'fal-video-key' ? 'fal-secret-should-not-leak' : null
    );
    try {
      const backends = await videoMod.detectVideoBackends('http://127.0.0.1:8188');
      expect(Array.isArray(backends.backends)).toBe(true);
      const builtin = backends.backends.find((b: any) => b.id === 'builtin-cinema');
      expect(builtin?.available).toBe(true);
      const fal = backends.backends.find((b: any) => b.id === 'fal');
      expect(fal?.available).toBe(true);
      expect(JSON.stringify(backends)).not.toContain('fal-secret-should-not-leak');
    } finally {
      spy.mockRestore();
      dbMod.deleteApiKey(k.id);
    }
  });

  it('creates, persists, renders shot fallback, and exports video project safely', async () => {
    const manifest = await videoMod.createVideoPlan({
      prompt: 'A neon cyberpunk courier riding a bike through rain toward a skyscraper.',
      style: 'cyberpunk',
      aspectRatio: '16:9',
      tier: 'draft',
      backend: 'builtin-cinema',
      includeVoiceover: false,
      includeCaptions: true,
    });

    expect(manifest.id).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(manifest.shots.length).toBe(3);
    expect(manifest.bible.colorPalette.length).toBeGreaterThanOrEqual(2);

    const listed = videoMod.listVideoProjects();
    expect(listed.some((p: any) => p.id === manifest.id)).toBe(true);

    const updated = await videoMod.renderShotAssets(manifest.id, manifest.shots[0].id, {
      backend: 'builtin-cinema',
      includeVoiceover: false,
    });
    const renderedShot = updated.shots.find((s: any) => s.id === manifest.shots[0].id);
    expect(renderedShot.stillStatus).toBe('ready');
    expect(renderedShot.stillDataUrl).toMatch(/^data:image\//);
    expect(renderedShot.backendUsed).toBe('builtin-cinema');

    const fakeWebm = Buffer.from('1A45DFA3test-webm-bytes').toString('base64');
    const saved = await videoMod.saveExportedVideo({
      projectId: manifest.id,
      base64Data: fakeWebm,
      extension: 'webm',
    });
    expect(fs.existsSync(saved.exportedPath)).toBe(true);
    expect(saved.exportedPath).toContain(tempUserDataDir);

    await expect(
      videoMod.saveExportedVideo({
        projectId: '../../escape',
        base64Data: fakeWebm,
        extension: 'webm',
      })
    ).rejects.toThrow();

    expect(videoMod.deleteVideoProject(manifest.id)).toBe(true);
  });
});
