import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Persistent disk cache so server restarts never re-consume Gemini TTS daily quota
const TTS_CACHE_DIR = path.resolve(__dirname, '.tts-cache');
try {
  fs.mkdirSync(TTS_CACHE_DIR, { recursive: true });
} catch {
  // Fallback to memory-only cache if filesystem is read-only
}

// Dedicated module-scope TTS client with v1beta (required for speechMetadata / speechConfig)
const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const ALLOWED_VOICES = new Set(['Kore', 'Zephyr', 'Puck', 'Charon', 'Aoede']);
const MAX_TTS_CACHE_ITEMS = 120;
const ttsMemoryCache = new Map<string, Buffer>();

type TtsModelName = 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts';
const modelQuotaCooldownUntil = new Map<TtsModelName, number>();
const QUOTA_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes cooldown per exhausted model

class TtsQuotaExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TtsQuotaExceededError';
  }
}

function isQuotaError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err || '');
  const status = (err as { status?: number; code?: number })?.status ?? (err as { code?: number })?.code;
  return (
    status === 429 ||
    raw.includes('429') ||
    raw.includes('RESOURCE_EXHAUSTED') ||
    raw.toLowerCase().includes('quota')
  );
}

function cacheHash(key: string): string {
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 32);
}

function getCachedTts(key: string): Buffer | undefined {
  const mem = ttsMemoryCache.get(key);
  if (mem) {
    ttsMemoryCache.delete(key);
    ttsMemoryCache.set(key, mem);
    return mem;
  }

  try {
    const filePath = path.join(TTS_CACHE_DIR, `${cacheHash(key)}.wav`);
    if (fs.existsSync(filePath)) {
      const diskBuf = fs.readFileSync(filePath);
      if (diskBuf.byteLength > 100) {
        setMemoryCache(key, diskBuf);
        return diskBuf;
      }
    }
  } catch {
    // ignore disk read errors
  }

  return undefined;
}

function setMemoryCache(key: string, buf: Buffer): void {
  if (ttsMemoryCache.has(key)) {
    ttsMemoryCache.delete(key);
  } else if (ttsMemoryCache.size >= MAX_TTS_CACHE_ITEMS) {
    const oldestKey = ttsMemoryCache.keys().next().value;
    if (oldestKey) ttsMemoryCache.delete(oldestKey);
  }
  ttsMemoryCache.set(key, buf);
}

function setCachedTts(key: string, buf: Buffer): void {
  setMemoryCache(key, buf);
  try {
    const filePath = path.join(TTS_CACHE_DIR, `${cacheHash(key)}.wav`);
    fs.writeFileSync(filePath, buf);
  } catch {
    // ignore disk write errors on read-only environments
  }
}

async function generateWithModel(
  model: TtsModelName,
  text: string,
  voiceName: string,
  style: string
): Promise<Buffer> {
  const response = await ttsAi.models.generateContent({
    model,
    contents: [
      {
        role: 'user',
        parts: [
          {
            text,
            speechMetadata: {
              style,
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      },
    },
  });

  const base64Audio =
    response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error(`${model} did not return audio data`);
  }

  // Unary Gemini 3.8 TTS returns a complete 24kHz mono 16-bit WAV file
  return Buffer.from(base64Audio, 'base64');
}

async function synthesizeThaiSpeech(
  text: string,
  voiceName: string,
  style: string
): Promise<Buffer> {
  const models: TtsModelName[] = [
    'gemini-3.8-flash-tts',
    'gemini-3.8-flash-lite-tts',
  ];

  const now = Date.now();
  let sawQuotaError = false;
  let lastError: unknown = null;

  for (const model of models) {
    const blockedUntil = modelQuotaCooldownUntil.get(model) || 0;
    if (blockedUntil > now) {
      sawQuotaError = true;
      continue;
    }

    try {
      return await generateWithModel(model, text, voiceName, style);
    } catch (err) {
      lastError = err;
      if (isQuotaError(err)) {
        sawQuotaError = true;
        // Stop hammering this model on 429; immediately try alternate model or return 429
        modelQuotaCooldownUntil.set(model, Date.now() + QUOTA_COOLDOWN_MS);
        continue;
      }
      // Single brief retry ONLY for non-quota transient network glitches
      await new Promise((r) => setTimeout(r, 400));
      try {
        return await generateWithModel(model, text, voiceName, style);
      } catch (retryErr) {
        lastError = retryErr;
        if (isQuotaError(retryErr)) {
          sawQuotaError = true;
          modelQuotaCooldownUntil.set(model, Date.now() + QUOTA_COOLDOWN_MS);
        }
      }
    }
  }

  if (sawQuotaError) {
    throw new TtsQuotaExceededError(
      'โควตาสร้างเสียงพากย์ AI ฟรีรายวันเต็มชั่วคราว (10 ครั้ง/วัน) ระบบสลับเป็นเสียงบรรยายเบราว์เซอร์ให้อัตโนมัติ'
    );
  }

  throw lastError || new Error('TTS generation failed');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, ttsReady: Boolean(process.env.GEMINI_API_KEY) });
  });

  // High-fidelity Studio Thai TTS endpoint with persistent disk caching & graceful 429 handling
  app.post('/api/tutorial-tts', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error: 'API_KEY_MISSING',
          message: 'GEMINI_API_KEY is not configured on the server',
        });
        return;
      }

      const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!rawText) {
        res.status(400).json({ error: 'INVALID_REQUEST', message: 'Missing text parameter' });
        return;
      }
      const text = rawText.slice(0, 800);

      const requestedVoice =
        typeof req.body?.voiceName === 'string' ? req.body.voiceName.trim() : 'Aoede';
      const voiceName = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : 'Aoede';

      const requestedStyle =
        typeof req.body?.style === 'string' && req.body.style.trim()
          ? req.body.style.trim().slice(0, 260)
          : 'Smooth, unhurried, friendly native Thai female narrator for an official video guide. Speak clearly with natural Thai intonation, steady rhythm, and gentle pauses between clauses. Never rush or stutter.';

      const cacheKey = `v2|${voiceName}|${requestedStyle}|${text}`;
      let wavBuffer = getCachedTts(cacheKey);
      if (!wavBuffer) {
        wavBuffer = await synthesizeThaiSpeech(text, voiceName, requestedStyle);
        setCachedTts(cacheKey, wavBuffer);
      }

      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(wavBuffer);
    } catch (err: unknown) {
      if (err instanceof TtsQuotaExceededError || isQuotaError(err)) {
        res.status(429).json({
          error: 'QUOTA_EXCEEDED',
          message:
            'โควตาสร้างเสียงพากย์ AI ฟรีรายวันเต็มแล้ว (Free Tier จำกัด 10 ครั้ง/วัน) หากต้องการใช้งานต่อเนื่องสามารถเลือก API Key แบบเปิด Billing ใน Settings > Secrets ได้ครับ',
        });
        return;
      }
      const msg = err instanceof Error ? err.message : 'TTS generation failed';
      console.warn('[/api/tutorial-tts] Non-quota error:', msg);
      res.status(502).json({ error: 'TTS_FAILED', message: msg });
    }
  });

  const httpServer = http.createServer(app);

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled =
      process.env.DISABLE_HMR === 'true' ||
      Boolean(process.env.K_SERVICE) ||
      Boolean(process.env.APP_URL);
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        ws: hmrDisabled ? false : undefined,
        watch: hmrDisabled ? null : undefined,
      },
      appType: 'spa',
    });

    if (hmrDisabled) {
      const viteClientNoWsShim = `
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function injectQuery(url, queryToInject) {
  if (!url || !queryToInject) return url;
  const sep = url.includes('?') ? '&' : '?';
  return url + sep + queryToInject;
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export class ErrorOverlay extends HTMLElement {}
`;
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(viteClientNoWsShim);
      });
    }

    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
