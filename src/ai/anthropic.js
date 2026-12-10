/**
 * Anthropic Claude Messages API provider using native Node.js fetch.
 */
export class AnthropicProvider {
  constructor(config) {
    this.name = 'anthropic';
    this.config = config;
  }

  isConfigured() {
    return Boolean(this.config.anthropicApiKey && this.config.anthropicApiKey.trim().length > 5);
  }

  async chat({ systemInstruction, history = [], message, model, senderName = '' }) {
    if (!this.isConfigured()) {
      throw new Error('ANTHROPIC_API_KEY tanımlı değil.');
    }

    const targetModel = model || this.config.anthropicModel || 'claude-3-5-sonnet-latest';
    const messages = [];

    for (const item of history) {
      if (!item?.content) continue;
      const role = item.role === 'assistant' || item.role === 'model' ? 'assistant' : 'user';
      const content =
        role === 'user' && item.senderName
          ? `[${item.senderName}]: ${item.content}`
          : item.content;
      const prev = messages[messages.length - 1];
      if (prev && prev.role === role) {
        prev.content += `\n${content}`;
      } else {
        messages.push({ role, content });
      }
    }

    const currentText = senderName ? `[${senderName}]: ${message}` : message;
    const prev = messages[messages.length - 1];
    if (prev && prev.role === 'user') {
      prev.content += `\n${currentText}`;
    } else {
      messages.push({ role: 'user', content: currentText });
    }

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.config.anthropicApiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: targetModel,
        max_tokens: 2048,
        system: systemInstruction,
        messages,
      }),
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(`Anthropic HTTP ${response.status}: ${errBody.slice(0, 300)}`);
    }

    const data = await response.json();
    const text = (data?.content || [])
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n')
      .trim();

    return {
      text: text || 'Üzgünüm, bir yanıt üretilemedi.',
      sources: [],
      provider: this.name,
      model: targetModel,
    };
  }

  async summarizeConversation({ previousSummary = '', messages = [], model }) {
    const transcript = messages
      .map((m) => `${m.role === 'assistant' ? 'FenoAI' : m.senderName || 'Kullanıcı'}: ${m.content}`)
      .join('\n');

    const prompt = [
      'Aşağıdaki sohbeti gelecekte hatırlanacak önemli bilgilerle birlikte maksimum 6-8 cümlede Türkçe özetle.',
      previousSummary ? `Önceki özet:\n${previousSummary}` : '',
      `Yeni mesajlar:\n${transcript}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const res = await this.chat({
      systemInstruction: 'Sen kısa ve doğru sohbet özetleri çıkaran bir asistansın.',
      history: [],
      message: prompt,
      model,
    });
    return res.text;
  }
}
