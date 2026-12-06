// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as http from 'http';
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
      shell: { openExternal: vi.fn() },
    };
  }
  return originalLoad.apply(this, arguments);
};

describe('EXCO Voice Studio Engine (Kokoro vs Open-Source VoiceStudio TDD)', () => {
  let voiceMod: any;
  let mockServer: http.Server;
  let mockPort = 0;

  beforeAll(async () => {
    tempUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exco-voice-studio-test-'));
    mockServer = http.createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', app: 'VoiceStudio', version: '1.0.0' }));
        return;
      }
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: ['k2-fsa/OmniVoice', 'F5-TTS', 'CosyVoice-300M'] }));
        return;
      }
      if (req.url === '/v1/audio/speech' && req.method === 'POST') {
        const fakeWav = Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00');
        res.writeHead(200, { 'Content-Type': 'audio/wav' });
        res.end(fakeWav);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>(resolve => {
      mockServer.listen(0, '127.0.0.1', () => {
        const addr = mockServer.address();
        mockPort = typeof addr === 'object' && addr ? addr.port : 0;
        resolve();
      });
    });
    voiceMod = require(path.join(distMainDir, 'services/voice-studio.js'));
  });

  afterAll(() => {
    try { mockServer?.close(); } catch {}
    try { fs.rmSync(tempUserDataDir, { recursive: true, force: true }); } catch {}
  });

  it('validates VoiceStudio server URLs and rejects unsafe protocols', () => {
    expect(() => voiceMod.validateVoiceStudioUrl('file:///etc/passwd')).toThrow();
    expect(() => voiceMod.validateVoiceStudioUrl('javascript:alert(1)')).toThrow();
    expect(voiceMod.validateVoiceStudioUrl(`http://127.0.0.1:${mockPort}/`)).toBe(`http://127.0.0.1:${mockPort}`);
  });

  it('probes local VoiceStudio OSS server, exposes Kokoro vs VoiceStudio specs, and persists engine choice', async () => {
    const saved = voiceMod.saveVoiceStudioConfig({
      activeEngine: 'voicestudio',
      voiceStudioUrl: `http://127.0.0.1:${mockPort}`,
      voiceStudioModel: 'k2-fsa/OmniVoice',
      kokoroVoiceId: 'af_heart',
    });
    expect(saved.activeEngine).toBe('voicestudio');

    const status = await voiceMod.getVoiceStudioStatus();
    expect(status.voiceStudioOnline).toBe(true);
    expect(status.voiceStudioModels).toContain('k2-fsa/OmniVoice');
    expect(status.engines.some((e: any) => e.id === 'kokoro')).toBe(true);
    expect(status.engines.some((e: any) => e.id === 'voicestudio' && e.available === true)).toBe(true);

    const synth = await voiceMod.synthesizeWithVoiceStudio({
      text: 'Hello from VoiceStudio open source',
      engine: 'voicestudio',
      model: 'k2-fsa/OmniVoice',
    });
    expect(synth.audioBase64.length).toBeGreaterThan(0);
    expect(synth.source).toContain('voicestudio');
    expect(synth.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('runs side-by-side engine benchmark and produces performance recommendation', async () => {
    const bench = await voiceMod.benchmarkVoiceEngines({
      text: 'Quick benchmark test.',
      voiceStudioUrl: `http://127.0.0.1:${mockPort}`,
    });
    expect(bench.results.length).toBe(2);
    expect(typeof bench.recommendedEngine).toBe('string');
    expect(typeof bench.reason).toBe('string');
  }, 20000);
});
