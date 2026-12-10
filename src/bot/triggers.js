function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const KNOWN_COMMANDS = new Set([
  '/yardim', '/help', '/komutlar',
  '/sifirla', '/reset', '/temizle',
  '/ciz', '/resim', '/draw',
  '/ses', '/tts',
  '/sesli',
  '/ara', '/search',
  '/ozet',
  '/profil', '/kota',
  '/admin',
]);

export function parseCommand(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed.startsWith('/')) return null;
  const firstSpace = trimmed.search(/\s/);
  const rawCmd = (firstSpace === -1 ? trimmed : trimmed.slice(0, firstSpace)).toLowerCase();
  // Strip optional @bot suffix in commands (e.g. /yardim@FenoAI)
  const cmd = rawCmd.split('@')[0];
  if (!KNOWN_COMMANDS.has(cmd)) return null;
  const args = firstSpace === -1 ? '' : trimmed.slice(firstSpace + 1).trim();
  return { cmd, args };
}

/**
 * Strips leading @BOT_TAG or WhatsApp @numeric mentions from user message text.
 */
export function stripTriggerPrefix(text, config) {
  let cleaned = String(text || '').trim();

  if (config.botTag) {
    const tagRegex = new RegExp(`^${escapeRegex(config.botTag)}\\b[:,]?\\s*`, 'i');
    cleaned = cleaned.replace(tagRegex, '').trim();
  }

  if (config.botName) {
    const nameTagRegex = new RegExp(`^@${escapeRegex(config.botName)}\\b[:,]?\\s*`, 'i');
    cleaned = cleaned.replace(nameTagRegex, '').trim();
  }

  // Strip raw WhatsApp numeric mention prefix like "@905551234567 "
  cleaned = cleaned.replace(/^@\d{6,20}\s*/g, '').trim();

  return cleaned;
}

/**
 * Smart hybrid trigger evaluation:
 * - DMs: responds directly when BOT_TAG is empty (or when BOT_TAG / command / media is used).
 * - Groups: responds ONLY when bot is @mentioned, replied to, tagged with BOT_TAG/@BotName, or via /command.
 */
export function evaluateTrigger(msg, config) {
  const rawText = String(msg.text || '').trim();
  const cleanedText = stripTriggerPrefix(rawText, config);
  const directCmd = parseCommand(rawText) || parseCommand(cleanedText);

  const hasBotTagPrefix = Boolean(
    config.botTag && rawText.toLowerCase().startsWith(config.botTag.toLowerCase())
  );
  const hasBotNameTag = Boolean(
    config.botName && rawText.toLowerCase().startsWith(`@${config.botName.toLowerCase()}`)
  );

  if (msg.isGroup) {
    const triggered =
      msg.isBotMentioned ||
      msg.isReplyToBot ||
      hasBotTagPrefix ||
      hasBotNameTag ||
      Boolean(directCmd);

    return {
      shouldRespond: triggered,
      cleanText: cleanedText,
      command: directCmd,
    };
  }

  // Direct Message (DM)
  if (directCmd) {
    return { shouldRespond: true, cleanText: cleanedText, command: directCmd };
  }

  if (msg.mediaType) {
    // Media in DMs always gets processed unless a strict tag is required and caption doesn't match?
    // Even with BOT_TAG, media sent directly to the bot in DM is clearly intended for the bot.
    return { shouldRespond: true, cleanText: cleanedText, command: null };
  }

  if (!config.botTag) {
    return { shouldRespond: true, cleanText: cleanedText, command: null };
  }

  const dmTriggered = Boolean(hasBotTagPrefix || hasBotNameTag || msg.isReplyToBot);
  return {
    shouldRespond: dmTriggered,
    cleanText: cleanedText,
    command: null,
  };
}

const IMAGE_INTENT_PATTERNS = [
  /^(?:resim|g[oö]rsel|foto[gğ]raf|imaj|ill[uü]strasyon)\s+(?:olu[sş]tur|yap|[cç]iz|[uü]ret)\s*[:\-]?\s+(.+)$/i,
  /^(?:[sş]unu|bunu)\s+(?:g[oö]rsele\s+[cç]evir|[cç]iz|resmet|g[oö]rselle[sş]tir)\s*[:\-]?\s+(.+)$/i,
  /^(?:[cç]iz|[cç]izim\s+yap|g[oö]rselle[sş]tir|resmet)\s*[:\-]\s*(.+)$/i,
  /^(?:bana\s+)?(.+?)\s+(?:resmi|g[oö]rseli|foto[gğ]raf[ıi])\s+(?:olu[sş]tur|yap|[cç]iz|[uü]ret)[.!?]*$/i,
  /^(?:generate|create|draw|make)\s+(?:an?\s+)?(?:image|picture|illustration|photo)(?:\s+of)?\s*[:\-]?\s+(.+)$/i,
];

/**
 * Detects genuine natural-language image generation requests without false positives
 * on ordinary words like "çizgi film" or "HTML image tag".
 */
export function detectImageIntent(cleanText) {
  const text = String(cleanText || '').trim();
  if (!text || text.length < 5) return null;

  for (const regex of IMAGE_INTENT_PATTERNS) {
    const match = text.match(regex);
    if (match && match[1]) {
      const prompt = match[1].trim();
      if (prompt.length >= 2) {
        return prompt;
      }
    }
  }
  return null;
}
