import test from 'node:test';
import assert from 'node:assert/strict';
import { formatForWhatsApp, splitWhatsAppMessage } from '../src/whatsapp/format.js';
import { evaluateTrigger, detectImageIntent, parseCommand } from '../src/bot/triggers.js';
import { pcmToWav } from '../src/ai/audio.js';

test('formatForWhatsApp converts Markdown while preserving fenced code blocks', () => {
  const input = '## Başlık\n**Kalın** ve ~~üst~~ [Link](https://example.com)\n```js\nconst x = "**dokunma**";\n```';
  const out = formatForWhatsApp(input);
  assert.match(out, /\*Başlık\*/);
  assert.match(out, /\*Kalın\* ve ~üst~ Link \(https:\/\/example\.com\)/);
  assert.match(out, /const x = "\*\*dokunma\*\*";/);
});

test('splitWhatsAppMessage splits long text cleanly under maxLength', () => {
  const paragraph = 'Merhaba dünya! '.repeat(40).trim();
  const longText = `${paragraph}\n\n${paragraph}\n\n${paragraph}`;
  const chunks = splitWhatsAppMessage(longText, 300);
  assert.ok(chunks.length >= 3);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 300);
  }
});

test('evaluateTrigger handles DM tagless mode, DM tagged mode, and Group hybrid rules', () => {
  const openDmCfg = { botTag: '', botName: 'FenoAI' };
  const taggedDmCfg = { botTag: '@FenoAI', botName: 'FenoAI' };

  // Tagless DM responds directly
  const dm1 = evaluateTrigger({ isGroup: false, text: 'Selam nasılsın?' }, openDmCfg);
  assert.equal(dm1.shouldRespond, true);
  assert.equal(dm1.cleanText, 'Selam nasılsın?');

  // Tagged DM ignores untagged text, responds to tagged text
  const dm2 = evaluateTrigger({ isGroup: false, text: 'Selam' }, taggedDmCfg);
  assert.equal(dm2.shouldRespond, false);
  const dm3 = evaluateTrigger({ isGroup: false, text: '@FenoAI Selam' }, taggedDmCfg);
  assert.equal(dm3.shouldRespond, true);
  assert.equal(dm3.cleanText, 'Selam');

  // Group ignores normal chatter
  const grp1 = evaluateTrigger({ isGroup: true, text: 'Akşam halı saha var mı?', isBotMentioned: false, isReplyToBot: false }, openDmCfg);
  assert.equal(grp1.shouldRespond, false);

  // Group responds when mentioned, replied to, or using /command
  const grp2 = evaluateTrigger({ isGroup: true, text: '@905551112233 Hava nasıl?', isBotMentioned: true, isReplyToBot: false }, openDmCfg);
  assert.equal(grp2.shouldRespond, true);
  assert.equal(grp2.cleanText, 'Hava nasıl?');

  const grp3 = evaluateTrigger({ isGroup: true, text: 'Bunu açıklar mısın?', isBotMentioned: false, isReplyToBot: true }, openDmCfg);
  assert.equal(grp3.shouldRespond, true);

  const grp4 = evaluateTrigger({ isGroup: true, text: '/ciz uzayda kedi', isBotMentioned: false, isReplyToBot: false }, openDmCfg);
  assert.equal(grp4.shouldRespond, true);
  assert.deepEqual(grp4.command, { cmd: '/ciz', args: 'uzayda kedi' });
});

test('detectImageIntent matches genuine image requests and avoids false positives', () => {
  assert.equal(detectImageIntent('resim oluştur: güneşli bir sahil'), 'güneşli bir sahil');
  assert.equal(detectImageIntent('şunu görsele çevir: cyberpunk İstanbul'), 'cyberpunk İstanbul');
  assert.equal(detectImageIntent('create an image of a dragon flying'), 'a dragon flying');
  assert.equal(detectImageIntent('bana uzayda yürüyen kedi resmi çiz'), 'uzayda yürüyen kedi');

  // False positive guards!
  assert.equal(detectImageIntent('En iyi çizgi film önerisi nedir?'), null);
  assert.equal(detectImageIntent('HTML image tag nasıl kullanılır?'), null);
  assert.equal(detectImageIntent('Bu resim dosyası neden açılmıyor?'), null);
  assert.equal(detectImageIntent('Çizim programı önerir misin?'), null);
});

test('parseCommand recognizes valid commands and ignores unknown slash text', () => {
  assert.deepEqual(parseCommand('/yardim'), { cmd: '/yardim', args: '' });
  assert.deepEqual(parseCommand('/admin model gemini/gemini-2.5-pro'), {
    cmd: '/admin',
    args: 'model gemini/gemini-2.5-pro',
  });
  assert.equal(parseCommand('/bilinmeyen test'), null);
});

test('pcmToWav produces valid RIFF WAVE header', () => {
  const pcm = Buffer.alloc(100, 0x01);
  const wav = pcmToWav(pcm, { sampleRate: 24000, channels: 1, bitsPerSample: 16 });
  assert.equal(wav.length, 144);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt32LE(40), 100);
});
