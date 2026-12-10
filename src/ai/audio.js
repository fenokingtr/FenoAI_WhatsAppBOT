import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import os from 'os';
import path from 'path';

const execFileAsync = promisify(execFile);

let cachedFfmpegAvailable = null;

/**
 * Checks once whether ffmpeg is installed on PATH for WhatsApp-native OGG/Opus PTT conversion.
 */
export async function isFfmpegAvailable() {
  if (cachedFfmpegAvailable !== null) return cachedFfmpegAvailable;
  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 3000 });
    cachedFfmpegAvailable = true;
  } catch {
    cachedFfmpegAvailable = false;
  }
  return cachedFfmpegAvailable;
}

/**
 * Wraps raw signed 16-bit little-endian PCM bytes into a standard RIFF WAVE buffer.
 */
export function pcmToWav(pcmBuffer, { sampleRate = 24000, channels = 1, bitsPerSample = 16 } = {}) {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // Linear PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);

  return Buffer.concat([header, pcmBuffer]);
}

function parseSampleRate(mimeType = '') {
  const match = String(mimeType).match(/rate=(\d+)/i);
  return match ? Number.parseInt(match[1], 10) : 24000;
}

/**
 * Prepares Gemini TTS audio output for WhatsApp delivery.
 * Converts to OGG/Opus (true PTT voice note) when ffmpeg is available,
 * otherwise falls back cleanly to a valid WAV buffer.
 */
export async function prepareWhatsAppAudio(rawBuffer, mimeType = 'audio/L16;codec=pcm;rate=24000') {
  const normalizedMime = String(mimeType || '').toLowerCase();
  const isPcm = normalizedMime.includes('pcm') || normalizedMime.includes('l16');
  const wavBuffer = isPcm
    ? pcmToWav(rawBuffer, { sampleRate: parseSampleRate(mimeType) })
    : rawBuffer;

  if (normalizedMime.includes('ogg')) {
    return { buffer: rawBuffer, mimeType: 'audio/ogg; codecs=opus', ptt: true };
  }

  if (await isFfmpegAvailable()) {
    const tmpBase = path.join(os.tmpdir(), `fenoai-tts-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    const inputPath = `${tmpBase}.wav`;
    const outputPath = `${tmpBase}.ogg`;
    try {
      fs.writeFileSync(inputPath, wavBuffer);
      await execFileAsync(
        'ffmpeg',
        ['-y', '-i', inputPath, '-c:a', 'libopus', '-b:a', '32k', '-vbr', 'on', '-ac', '1', outputPath],
        { timeout: 15000 }
      );
      const oggBuffer = fs.readFileSync(outputPath);
      return { buffer: oggBuffer, mimeType: 'audio/ogg; codecs=opus', ptt: true };
    } catch {
      // Fall back to WAV if ffmpeg transcoding fails
    } finally {
      try { fs.unlinkSync(inputPath); } catch {}
      try { fs.unlinkSync(outputPath); } catch {}
    }
  }

  return {
    buffer: wavBuffer,
    mimeType: isPcm ? 'audio/wav' : mimeType || 'audio/wav',
    ptt: false,
  };
}
