<div align="center">
  <h1>FenoAI WhatsApp Bot <kbd>v3.0</kbd></h1>
  <p><strong>Headless Multi-Provider Multimodal WhatsApp AI Assistant</strong></p>
  <p>
    <img src="https://img.shields.io/badge/Node.js-20+-111114?style=for-the-badge&labelColor=17171c&logo=nodedotjs&logoColor=e11d48" alt="Node.js 20+" />
    <img src="https://img.shields.io/badge/Baileys-v7-111114?style=for-the-badge&labelColor=17171c&logo=whatsapp&logoColor=f4f4f6" alt="Baileys" />
    <img src="https://img.shields.io/badge/Gemini%20%7C%20OpenAI%20%7C%20Claude-Multi--AI-111114?style=for-the-badge&labelColor=17171c&logo=googlegemini&logoColor=f4f4f6" alt="Multi-AI" />
    <img src="https://img.shields.io/badge/SQLite-Embedded-111114?style=for-the-badge&labelColor=17171c&logo=sqlite&logoColor=f4f4f6" alt="SQLite" />
    <img src="https://img.shields.io/badge/Docker-Ready-111114?style=for-the-badge&labelColor=17171c&logo=docker&logoColor=f4f4f6" alt="Docker" />
    <a href="./LICENSE">
      <img src="https://img.shields.io/badge/License-AGPL--3.0-e11d48?style=for-the-badge&labelColor=111114" alt="AGPL-3.0" />
    </a>
  </p>
</div>

---

**FenoAI v3.0** is a next-generation WhatsApp AI assistant running directly over WebSockets via `@whiskeysockets/baileys` — **without Chromium or Puppeteer**. Powered by the official `@google/genai` SDK alongside **OpenAI, OpenRouter, and Anthropic Claude**, it delivers full multimodal media understanding, real image generation, text-to-speech voice replies (TTS), embedded SQLite conversational memory, and a password-protected Web Admin Dashboard.

---

## Highlights

- **Headless Baileys Engine (No Chromium)**: ~10× lower RAM footprint without Puppeteer crashes, instant startup, QR code & phone-number **Pairing Code** authentication, and exponential backoff auto-reconnect.
- **Multi-Provider AI & Official `@google/genai` SDK**:
  - **Google Gemini (Primary)**: Structured multi-turn chat, **Google Search Grounding** for live web results, native image generation (`gemini-2.5-flash-image` / `imagen-3` / `imagen-4`), and **TTS voice replies** (`gemini-2.5-flash-preview-tts`).
  - **OpenAI / OpenRouter / Anthropic Claude**: Hot-swap models at runtime via `.env`, `/admin model`, or the Web Dashboard with zero restarts.
- **Full Multimodal Media Pipeline (Single Download)**:
  - Analyzes **Images**, **PDF**, **DOCX**, **TXT/CSV/JSON/MD**, **WhatsApp Voice Notes (PTT)**, **Audio**, and **Video**.
  - Respects media captions and quoted/replied messages, storing summaries back into chat memory.
  - Enforces max file size limits and automatic TTL cleanup for `uploads/`.
- **Smart Hybrid Triggering (DM & Group Aware)**:
  - **Direct Messages**: Replies directly when `BOT_TAG` is empty, or listens for the configured tag when set.
  - **Group Chats**: Activates strictly when `@mentioned`, replied to, or invoked with a `/` command.
- **Embedded SQLite Memory & Auto-Summarization**:
  - Zero-native-build embedded SQLite (`sql.js`) across Windows, Linux, and macOS plus chronological daily text logs.
  - Automatically condenses older turns in long conversations to preserve context while reducing token cost.
- **Access Control & Anti-Spam**:
  - Per-user sliding-window rate limiting, daily image/TTS quotas, per-chat sequential execution queues (race-condition protection), blacklist/whitelist rules, and maintenance mode.
- **Protected Web Management Dashboard**:
  - Live QR & pairing code pairing, real-time metrics with 14-day activity chart, chat history browser/reset, live model/prompt/quota tuning, access rule editor, and SSE live log streaming.

---

## Quick Start

### 1. Prerequisites
- **Node.js 20+** (Node 22 recommended)
- At least one AI API key (recommended: `GEMINI_API_KEY` from [Google AI Studio](https://aistudio.google.com/))
- *(Optional)* `ffmpeg` for WhatsApp PTT OGG/Opus voice-note conversion (gracefully falls back to standard WAV audio if absent; preinstalled in Docker image).

### 2. Install & Configure
```bash
git clone https://github.com/fenokingtr/FenoAI_WhatsAppBOT.git
cd FenoAI_WhatsAppBOT
npm install
cp .env.example .env
```

Edit `.env` and populate at least:
```env
GEMINI_API_KEY=your_api_key_here
ADMIN_NUMBERS=905551234567
ADMIN_PASSWORD=your_strong_panel_password
```

### 3. Start the Bot
```bash
npm start
```
- **Terminal**: Scan the QR code printed directly in the console.
- **Web Dashboard**: Visit `http://127.0.0.1:3000`, sign in with `ADMIN_PASSWORD`, and pair or manage the bot live.

---

## Deployment

### Docker Compose
```bash
cp .env.example .env
# Edit .env with your credentials
docker compose up -d --build
docker compose logs -f
```

### PM2
```bash
npm install -g pm2
pm2 start ecosystem.config.cjs
pm2 logs fenoai-bot
```

---

## WhatsApp Commands

### User Commands
| Command | Description |
| :--- | :--- |
| `/yardim` | Lists all available commands |
| `/ciz <prompt>` | Generates an AI image and sends it directly to chat |
| `/ses <text>` | Converts text to a voice message (TTS) |
| `/sesli ac` / `/sesli kapat` | Toggles automatic voice replies for the current chat |
| `/ara <query>` | Answers with live Google Search grounding and sources |
| `/ozet` | Displays the current chat's memory summary |
| `/sifirla` | Clears conversation history and summary for this chat |
| `/profil` | Shows daily message, image, and TTS quota usage |

Natural-language image requests (e.g. `resim oluştur: gün batımında kapadokya`) are also detected accurately without false positives from casual mentions of words like `"image"` or `"çizgi film"`.

### Admin Commands (`ADMIN_NUMBERS`)
| Command | Description |
| :--- | :--- |
| `/admin durum` | Shows uptime, memory usage, active model, and daily stats |
| `/admin model <provider/model>` | Live-switches the active AI provider or model |
| `/admin arama ac\|kapat` | Enables or disables Google Search grounding |
| `/admin prompt <text\|sifirla>` | Live-updates or resets the bot system persona |
| `/admin engelle <number>` | Adds a user or group to the blacklist |
| `/admin kaldir <number>` | Removes a blacklist or whitelist rule |
| `/admin izin <number\|bu>` | Adds a number or the current group to the whitelist |
| `/admin mod acik\|izinli` | Switches between public mode and whitelist-only mode |
| `/admin duraklat` / `/admin devam` | Toggles maintenance mode |
| `/admin temizle` | Immediately purges expired temporary media files |

---

## Project Structure

```text
FenoAI_WhatsAppBOT/
├── src/
│   ├── index.js                # Entrypoint & graceful shutdown
│   ├── config.js               # Environment config + live runtime overrides
│   ├── logger.js               # Pino logger + SSE stream + daily text logs
│   ├── db/database.js          # Embedded SQLite (sql.js) persistence layer
│   ├── ai/
│   │   ├── index.js            # Multi-provider AI router
│   │   ├── gemini.js           # Official @google/genai (chat, search, image, media, TTS)
│   │   ├── openaiCompatible.js # OpenAI & OpenRouter adapter
│   │   ├── anthropic.js        # Anthropic Claude adapter
│   │   └── audio.js            # PCM->WAV & ffmpeg OGG/Opus PTT converter
│   ├── whatsapp/
│   │   ├── client.js           # Baileys client (QR, Pairing Code, auto-reconnect)
│   │   └── format.js           # WhatsApp markdown formatting, splitting & parser
│   ├── services/
│   │   ├── media.js            # Single-download media pipeline & TTL cleanup
│   │   ├── accessControl.js    # Admin, blacklist/whitelist, rate-limit, quota & queue
│   │   └── memory.js           # SQLite chat memory & auto-summarization
│   ├── bot/
│   │   ├── triggers.js         # Hybrid DM/Group triggers & image intent detection
│   │   ├── commands.js         # User & admin command router
│   │   └── handler.js          # Core message processing pipeline
│   └── web/
│       ├── server.js           # Authenticated Express API + SSE server
│       └── public/             # Web Admin Dashboard UI
├── test/                       # Unit & integration test suite (npm test)
├── Dockerfile
├── docker-compose.yml
├── ecosystem.config.cjs
└── .env.example
```

---

## Testing

```bash
npm test
```

## Security & License

- See [SECURITY.md](./SECURITY.md) for security guidelines.
- Licensed under **AGPL-3.0** — see [LICENSE](./LICENSE) for details.

---

<div align="center">
  <sub>Built by <a href="https://github.com/fenokingtr"><strong>Bedrettin Kökcü (FenoKingTR)</strong></a> · <a href="mailto:bedrettinkokcu@gmail.com">bedrettinkokcu@gmail.com</a> · <a href="https://fenokingtr.xyz">fenokingtr.xyz</a></sub>
</div>
