import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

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
const MAX_TTS_CACHE_ITEMS = 80;
const ttsCache = new Map<string, Buffer>();

function getCachedTts(key: string): Buffer | undefined {
  const existing = ttsCache.get(key);
  if (existing) {
    // Refresh LRU order
    ttsCache.delete(key);
    ttsCache.set(key, existing);
  }
  return existing;
}

function setCachedTts(key: string, buf: Buffer): void {
  if (ttsCache.has(key)) {
    ttsCache.delete(key);
  } else if (ttsCache.size >= MAX_TTS_CACHE_ITEMS) {
    const oldestKey = ttsCache.keys().next().value;
    if (oldestKey) ttsCache.delete(oldestKey);
  }
  ttsCache.set(key, buf);
}

async function synthesizeThaiSpeech(
  text: string,
  voiceName: string,
  style: string
): Promise<Buffer> {
  const maxAttempts = 2;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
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
        throw new Error('Gemini TTS did not return audio data');
      }

      // Unary gemini-3.8-flash-lite-tts returns a complete 24kHz mono 16-bit WAV file
      return Buffer.from(base64Audio, 'base64');
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 450 * attempt));
      }
    }
  }

  throw lastError;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, ttsReady: Boolean(process.env.GEMINI_API_KEY) });
  });

  // Studio-quality Thai TTS endpoint for the interactive tutorial video
  app.post('/api/tutorial-tts', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured on the server',
        });
        return;
      }

      const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!rawText) {
        res.status(400).json({ error: 'Missing text parameter' });
        return;
      }
      const text = rawText.slice(0, 800);

      const requestedVoice =
        typeof req.body?.voiceName === 'string' ? req.body.voiceName.trim() : 'Kore';
      const voiceName = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : 'Kore';

      const requestedStyle =
        typeof req.body?.style === 'string' && req.body.style.trim()
          ? req.body.style.trim().slice(0, 220)
          : 'Warm, clear, articulate Thai official training narrator. Natural smooth pacing, polite tone, crisp Thai pronunciation.';

      const cacheKey = `${voiceName}|${requestedStyle}|${text}`;
      let wavBuffer = getCachedTts(cacheKey);
      if (!wavBuffer) {
        wavBuffer = await synthesizeThaiSpeech(text, voiceName, requestedStyle);
        setCachedTts(cacheKey, wavBuffer);
      }

      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(wavBuffer);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'TTS generation failed';
      console.error('[/api/tutorial-tts] Error:', msg);
      res.status(502).json({ error: msg });
    }
  });

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
