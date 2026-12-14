/// <reference types="@cloudflare/workers-types" />

// Aura-2 bills per character, so cap the input.
export const MAX_SPEAK_LENGTH = 40;

// Telegram shows a voice message only for Opus audio in an OGG file.
export async function textToVoice(ai: Ai, text: string): Promise<Blob> {
  const res = await ai.run(
    '@cf/deepgram/aura-2-en',
    { text, speaker: 'orion', encoding: 'opus', container: 'ogg' },
    { returnRawResponse: true }
  );
  if (!res.ok) {
    throw new Error(`Workers AI speech failed: ${res.status} ${await res.text()}`);
  }
  return res.blob();
}
