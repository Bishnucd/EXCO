/**
 * EXCO Local AI Gateway — OpenAI-Compatible Router & Failover Endpoint
 * Exposes http://127.0.0.1:21420/v1 so local tools and editors can route
 * requests through EXCO's unified key pool, workflow tiers, and failover engine.
 */

import * as crypto from 'crypto';
import * as http from 'http';
import { getApiKeys } from '@main/database';
import { getApiKey as getStoredApiKey, decrypt } from '@main/services/credential-vault';
import { providerManager } from '@main/services/ai-providers';
import {
  collectAllModelCandidates,
  compressPromptWhitespace,
  isAuthError,
  markKeyAuthFailed,
  markModelExhausted,
  recordModelSuccess,
  routeTurnWithOverviewer,
  type RoutedCandidate,
} from '@main/services/model-router';
import { resolveApiKeyProfile, type ModelCategory } from '@shared/utils';
import type { ApiKeyEntry, Message } from '@shared/types';

export interface ExcoGatewayStatus {
  running: boolean;
  port: number;
  baseUrl: string;
  authToken?: string;
  requestsServed: number;
  failoversHandled: number;
  tokensSavedEstimate: number;
  lastError?: string;
}

const DEFAULT_GATEWAY_PORT = 21420;

let server: http.Server | null = null;
let activePort = DEFAULT_GATEWAY_PORT;
let gatewayAuthToken: string = crypto.randomBytes(32).toString('hex');
let requestsServed = 0;
let failoversHandled = 0;
let tokensSavedEstimate = 0;
let lastError: string | undefined;

function ensureGatewayAuthToken(): string {
  if (!gatewayAuthToken) {
    gatewayAuthToken = crypto.randomBytes(32).toString('hex');
  }
  return gatewayAuthToken;
}

function isAllowedLoopbackHost(hostHeader?: string): boolean {
  if (!hostHeader) return true;
  return /^(127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i.test(hostHeader.trim());
}

function isAllowedOrigin(originHeader?: string): boolean {
  if (!originHeader) return true;
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i.test(originHeader.trim());
}

function isValidBearerAuth(authHeader: string | string[] | undefined): boolean {
  const raw = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (!raw || typeof raw !== 'string') return false;
  const match = raw.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const supplied = Buffer.from(match[1].trim(), 'utf8');
  const expected = Buffer.from(ensureGatewayAuthToken(), 'utf8');
  if (supplied.length !== expected.length) return false;
  return crypto.timingSafeEqual(supplied, expected);
}

async function resolveKeySecret(match: ApiKeyEntry): Promise<string | null> {
  const k = await getStoredApiKey(match.providerId, match.keyName);
  if (k) return k;
  if (match.encryptedKey && !match.encryptedKey.startsWith('encrypted:')) {
    try {
      return await decrypt(match.encryptedKey);
    } catch {}
  }
  return null;
}

function mapRouteProfileToWorkflow(model?: string): { requestedModel?: string; workflowMode: ModelCategory } {
  const m = String(model || '').trim().toLowerCase();
  if (m === 'exco/fast' || m === 'exco/turbo') {
    return { requestedModel: 'auto', workflowMode: 'turbo' };
  }
  if (m === 'exco/deep-thought' || m === 'exco/reasoning' || m === 'exco/coding') {
    return { requestedModel: 'auto', workflowMode: 'deep-thought' };
  }
  if (m === 'exco/standard' || m === 'auto' || m === 'default' || !m) {
    return { requestedModel: 'auto', workflowMode: 'standard' };
  }
  return { requestedModel: model, workflowMode: 'standard' };
}

function readJsonBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 8 * 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(
          raw
            ? JSON.parse(raw, (key, value) =>
                key === '__proto__' || key === 'constructor' || key === 'prototype' ? undefined : value
              )
            : {}
        );
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

const GATEWAY_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Permitted-Cross-Domain-Policies': 'none',
};

const rateLimitBuckets = new Map<string, number[]>();

export function checkGatewayRateLimit(
  key: string,
  maxRequests = 60,
  windowMs = 60_000
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const nowMs = Date.now();
  const cutoff = nowMs - windowMs;
  const existing = rateLimitBuckets.get(key) || [];
  const active = existing.filter(ts => ts > cutoff);
  if (active.length >= maxRequests) {
    const oldest = active[0] || nowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    rateLimitBuckets.set(key, active);
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }
  active.push(nowMs);
  rateLimitBuckets.set(key, active);
  return { allowed: true, remaining: Math.max(0, maxRequests - active.length), retryAfterSeconds: 0 };
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown, extraHeaders: Record<string, string> = {}): void {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    ...GATEWAY_SECURITY_HEADERS,
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

async function handleListModels(res: http.ServerResponse): Promise<void> {
  const allKeys = getApiKeys();
  const pool = await collectAllModelCandidates(allKeys, resolveKeySecret);
  const seen = new Set<string>();
  const data: Array<{ id: string; object: string; created: number; owned_by: string }> = [
    { id: 'auto', object: 'model', created: 1700000000, owned_by: 'exco-gateway' },
    { id: 'exco/fast', object: 'model', created: 1700000000, owned_by: 'exco-gateway' },
    { id: 'exco/standard', object: 'model', created: 1700000000, owned_by: 'exco-gateway' },
    { id: 'exco/deep-thought', object: 'model', created: 1700000000, owned_by: 'exco-gateway' },
  ];
  for (const c of pool) {
    if (seen.has(c.modelId)) continue;
    seen.add(c.modelId);
    data.push({
      id: c.modelId,
      object: 'model',
      created: 1700000000,
      owned_by: c.providerDisplayName || c.providerId,
    });
  }
  sendJson(res, 200, { object: 'list', data });
}

async function handleChatCompletions(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const body = await readJsonBody(req);
  const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
  if (rawMessages.length === 0) {
    sendJson(res, 400, { error: { message: 'messages array is required', type: 'invalid_request_error' } });
    return;
  }

  let systemPrompt = '';
  const chatMessages: Message[] = [];
  let savedChars = 0;

  for (let i = 0; i < rawMessages.length; i++) {
    const m = rawMessages[i];
    const role = m?.role === 'assistant' ? 'assistant' : m?.role === 'system' ? 'system' : 'user';
    const rawText = typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? '');
    const compressed = compressPromptWhitespace(rawText);
    savedChars += Math.max(0, rawText.length - compressed.length);

    if (role === 'system') {
      systemPrompt = systemPrompt ? `${systemPrompt}\n\n${compressed}` : compressed;
    } else {
      chatMessages.push({
        id: `gw-${Date.now()}-${i}`,
        conversationId: 'exco-gateway',
        role,
        content: compressed,
        createdAt: Date.now(),
        status: 'complete',
      });
    }
  }
  if (savedChars > 0) {
    tokensSavedEstimate += Math.ceil(savedChars / 4);
  }

  const allKeys = getApiKeys();
  const pool = await collectAllModelCandidates(allKeys, resolveKeySecret);
  if (pool.length === 0) {
    sendJson(res, 503, { error: { message: 'No valid API keys configured in EXCO', type: 'service_unavailable' } });
    return;
  }

  const { requestedModel, workflowMode } = mapRouteProfileToWorkflow(body?.model);
  const lastUserText = [...chatMessages].reverse().find(m => m.role === 'user')?.content;
  const decision = await routeTurnWithOverviewer({
    pool,
    promptText: typeof lastUserText === 'string' ? lastUserText : '',
    requestedModel,
    workflowMode,
    preferredFailover: true,
  });

  const candidates: RoutedCandidate[] = decision?.candidates || pool;
  const failedAuthKeys = new Set<string>();
  let localFailovers = 0;
  let lastErrMsg = 'All routed models failed';

  for (let i = 0; i < candidates.length && i < 40; i++) {
    const cand = candidates[i];
    if (failedAuthKeys.has(cand.keyId)) continue;

    const profile = resolveApiKeyProfile(cand.keySecret, cand.providerId, cand.keyName);
    const provider = providerManager.getProviderForKeyProfile(cand.providerId, cand.keySecret, cand.keyName);
    if (provider) {
      const effectiveBase = profile.baseUrl || cand.baseUrl;
      provider.updateConfig({
        apiKey: cand.keySecret,
        ...(effectiveBase ? { baseUrl: effectiveBase } : {}),
      });
    }

    const startedAt = Date.now();
    try {
      const targetProviderKey = provider ? provider.getId() : cand.providerId;
      const response = await providerManager.complete(targetProviderKey, {
        model: cand.modelId,
        messages: chatMessages,
        systemPrompt: systemPrompt || undefined,
        temperature: typeof body?.temperature === 'number' ? body.temperature : undefined,
        maxTokens: typeof body?.max_tokens === 'number' ? body.max_tokens : undefined,
      });

      const content = (response?.content || '').trim();
      if (!content) {
        throw new Error(`Empty response from ${cand.modelId}`);
      }

      recordModelSuccess(cand.keyId, cand.modelId, Date.now() - startedAt);
      requestsServed += 1;
      failoversHandled += localFailovers;

      const completionId = `chatcmpl-exco-${Date.now()}`;
      const created = Math.floor(Date.now() / 1000);
      const usage = response.usage
        ? {
            prompt_tokens: response.usage.inputTokens,
            completion_tokens: response.usage.outputTokens,
            total_tokens: response.usage.totalTokens,
          }
        : { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };

      const extraHeaders = {
        'X-EXCO-Model': cand.modelId,
        'X-EXCO-Provider': cand.providerId,
        'X-EXCO-Failovers': String(localFailovers),
      };

      if (body?.stream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          ...GATEWAY_SECURITY_HEADERS,
          ...extraHeaders,
        });
        res.write(
          `data: ${JSON.stringify({
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model: cand.modelId,
            choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }],
          })}\n\n`
        );
        res.write(
          `data: ${JSON.stringify({
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model: cand.modelId,
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            usage,
          })}\n\n`
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      sendJson(
        res,
        200,
        {
          id: completionId,
          object: 'chat.completion',
          created,
          model: cand.modelId,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content },
              finish_reason: response.finishReason || 'stop',
            },
          ],
          usage,
        },
        extraHeaders
      );
      return;
    } catch (err: any) {
      lastErrMsg = err instanceof Error ? err.message : String(err);
      if (isAuthError(err)) {
        failedAuthKeys.add(cand.keyId);
        markKeyAuthFailed(cand.keyId, lastErrMsg);
      } else {
        markModelExhausted(cand.keyId, cand.modelId, lastErrMsg);
      }
      localFailovers += 1;
    }
  }

  sendJson(res, 502, {
    error: { message: lastErrMsg, type: 'upstream_error' },
  });
}

export async function startExcoGateway(port = DEFAULT_GATEWAY_PORT): Promise<ExcoGatewayStatus> {
  if (server) return getExcoGatewayStatus();

  const tryListen = (targetPort: number): Promise<number> =>
    new Promise((resolve, reject) => {
      const srv = http.createServer(async (req, res) => {
        if (!isAllowedLoopbackHost(req.headers.host)) {
          sendJson(res, 403, { error: { message: 'Forbidden host header', type: 'forbidden' } });
          return;
        }
        const originHeader = Array.isArray(req.headers.origin) ? req.headers.origin[0] : req.headers.origin;
        if (!isAllowedOrigin(originHeader)) {
          sendJson(res, 403, { error: { message: 'Cross-origin browser access is forbidden', type: 'forbidden' } });
          return;
        }
        if (req.method === 'OPTIONS') {
          res.writeHead(204, { 'Cache-Control': 'no-store', ...GATEWAY_SECURITY_HEADERS });
          res.end();
          return;
        }
        const urlPath = (req.url || '/').split('?')[0];
        try {
          const clientKey = `${req.socket?.remoteAddress || '127.0.0.1'}:${urlPath === '/v1/chat/completions' ? 'chat' : 'read'}`;
          const maxReqs = urlPath === '/v1/chat/completions' ? 60 : 120;
          const rl = checkGatewayRateLimit(clientKey, maxReqs, 60_000);
          if (!rl.allowed) {
            sendJson(
              res,
              429,
              { error: { message: 'Rate limit exceeded. Slow down requests.', type: 'rate_limit_error' } },
              { 'Retry-After': String(rl.retryAfterSeconds) }
            );
            return;
          }
          if (req.method === 'GET' && (urlPath === '/health' || urlPath === '/')) {
            const st = getExcoGatewayStatus();
            sendJson(res, 200, {
              status: 'ok',
              running: st.running,
              port: st.port,
              baseUrl: st.baseUrl,
              requestsServed: st.requestsServed,
              failoversHandled: st.failoversHandled,
              tokensSavedEstimate: st.tokensSavedEstimate,
            });
            return;
          }
          if (!isValidBearerAuth(req.headers.authorization)) {
            sendJson(res, 401, { error: { message: 'Unauthorized: valid Bearer token required', type: 'authentication_error' } });
            return;
          }
          if (req.method === 'GET' && urlPath === '/v1/models') {
            await handleListModels(res);
          } else if (req.method === 'POST' && urlPath === '/v1/chat/completions') {
            await handleChatCompletions(req, res);
          } else {
            sendJson(res, 404, { error: { message: `Unknown route: ${urlPath}` } });
          }
        } catch (err: any) {
          sendJson(res, 500, { error: { message: err?.message || 'Internal gateway error' } });
        }
      });

      srv.once('error', (err: any) => {
        if (err?.code === 'EADDRINUSE' && targetPort === DEFAULT_GATEWAY_PORT) {
          srv.close();
          tryListen(0).then(resolve).catch(reject);
        } else {
          reject(err);
        }
      });

      srv.listen(targetPort, '127.0.0.1', () => {
        server = srv;
        const addr = srv.address();
        activePort = typeof addr === 'object' && addr ? addr.port : targetPort;
        lastError = undefined;
        resolve(activePort);
      });
    });

  try {
    await tryListen(port);
  } catch (err: any) {
    lastError = err?.message || 'Failed to start EXCO Gateway';
  }
  return getExcoGatewayStatus();
}

export function stopExcoGateway(): void {
  if (server) {
    try {
      server.close();
    } catch {}
    server = null;
  }
}

export function getExcoGatewayStatus(): ExcoGatewayStatus {
  return {
    running: Boolean(server),
    port: activePort,
    baseUrl: `http://127.0.0.1:${activePort}/v1`,
    authToken: ensureGatewayAuthToken(),
    requestsServed,
    failoversHandled,
    tokensSavedEstimate,
    ...(lastError ? { lastError } : {}),
  };
}
