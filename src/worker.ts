/// <reference types="@cloudflare/workers-types" />
// Cloudflare Workers entry point. Workers can't run long-lived processes, so
// instead of polling (see src/index.ts) Telegram pushes updates to this
// Worker via a webhook.
import { handleChatGPTMessage } from './chatgpt';
import { splitMessage } from './helper';
import { MAX_SPEAK_LENGTH, textToVoice } from './speech';

export interface Env {
  AI: Ai;
  OPENAI_API_KEY: string;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
}

interface TelegramUpdate {
  message?: {
    chat: { id: number };
    from?: { username?: string };
    text?: string;
  };
}

async function sendMessage(token: string, chatId: number, text: string) {
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
  if (!res.ok) {
    console.error('Telegram sendMessage failed', res.status, await res.text());
  }
}

async function sendVoice(token: string, chatId: number, audio: Blob) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('voice', audio, 'voice.ogg');
  const res = await fetch(`https://api.telegram.org/bot${token}/sendVoice`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    console.error('Telegram sendVoice failed', res.status, await res.text());
  }
}

// "!dog" replies with a voice message that says "dog".
async function handleSpeak(word: string, chatId: number, env: Env) {
  if (!word) {
    await sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, 'Type a word after "!", for example: !dog');
    return;
  }
  if (word.length > MAX_SPEAK_LENGTH) {
    await sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, `Too long. Use ${MAX_SPEAK_LENGTH} characters or fewer.`);
    return;
  }
  try {
    const audio = await textToVoice(env.AI, word);
    await sendVoice(env.TELEGRAM_BOT_TOKEN, chatId, audio);
  } catch (error) {
    console.error('Speak voice failed', error);
    await sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, 'Error making the voice message');
  }
}

async function handleUpdate(update: TelegramUpdate, env: Env) {
  const msg = update.message;
  if (!msg?.text) return;

  if (msg.text.startsWith('!')) {
    await handleSpeak(msg.text.slice(1).trim(), msg.chat.id, env);
    return;
  }

  const reply = await handleChatGPTMessage(msg.from?.username || '', msg.text, env.OPENAI_API_KEY);
  for (const chunk of splitMessage(reply)) {
    await sendMessage(env.TELEGRAM_BOT_TOKEN, msg.chat.id, chunk);
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/webhook') {
      if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.TELEGRAM_WEBHOOK_SECRET) {
        return new Response('Unauthorized', { status: 401 });
      }
      const update = (await request.json()) as TelegramUpdate;
      // Ack Telegram right away so it doesn't retry; reply in the background.
      ctx.waitUntil(handleUpdate(update, env));
      return new Response('ok');
    }

    if (request.method === 'POST' && url.pathname === '/ask') {
      const { message } = (await request.json()) as { message: string };
      const reply = await handleChatGPTMessage('', message, env.OPENAI_API_KEY);
      return Response.json({ reply });
    }

    return new Response('Not found', { status: 404 });
  },
};
