# FenoAI WhatsApp AI Bot v3.0

**FenoAI v3.0**, Chromium/Puppeteer olmadan doğrudan WebSocket üzerinden çalışan (`@whiskeysockets/baileys`), resmi `@google/genai` SDK ve çoklu AI sağlayıcı desteğine (Gemini, OpenAI, OpenRouter, Anthropic Claude) sahip, tam multimodal analiz, gerçek görsel üretimi, sesli yanıt (TTS), SQLite hafıza ve şifreli Web Yönetim Paneli sunan yeni nesil WhatsApp yapay zeka asistanıdır.

---

## Öne Çıkan Özellikler

- **Baileys Altyapısı (Chromium Yok)**: Puppeteer çökme hataları olmadan ~10 kat daha düşük RAM kullanımı, hızlı başlangıç, QR kod + telefon numarasıyla eşleştirme (Pairing Code) ve üstel geri çekilmeli otomatik yeniden bağlanma.
- **Çoklu AI Sağlayıcı & Resmi `@google/genai` SDK**:
  - **Google Gemini** (ana sağlayıcı): Yapısal çok turlu sohbet, **Google Arama (Grounding)** ile güncel web bilgisi, gerçek görsel üretimi (`gemini-2.5-flash-image` / `imagen-3` / `imagen-4`), **TTS sesli yanıt** (`gemini-2.5-flash-preview-tts`).
  - **OpenAI / OpenRouter / Anthropic Claude**: `.env`, `/admin model` komutu veya Web Panelinden yeniden başlatmadan anında geçiş.
- **Tam Multimodal Medya Pipeline (Tek İndirme)**:
  - 🖼️ Görsel, 📄 PDF, DOCX, TXT/CSV/JSON/MD, 🎙️ WhatsApp Sesli Mesaj (PTT), 🎵 Ses ve 🎬 Video analizi.
  - Medya ile birlikte yazılan açıklama (caption) ve alıntılanan mesajlar dikkate alınır; analiz sonucu sohbet hafızasına kaydedilir.
  - Maksimum dosya boyutu koruması ve `uploads/` için otomatik süre sonu temizliği.
- **Akıllı Hibrit Tetikleme (DM & Grup Desteği)**:
  - **Özel Mesaj (DM)**: `BOT_TAG` boşsa etiketsiz doğrudan yanıt verir; doluysa etiketi arar.
  - **Gruplar**: Yalnızca bot `@etiketlendiğinde`, botun mesajına yanıt (reply) verildiğinde veya `/` komutu kullanıldığında devreye girer.
- **Gömülü SQLite Hafıza & Otomatik Özetleme**:
  - Windows, Linux ve macOS'ta C++ derlemesi gerektirmeyen gömülü SQLite (`sql.js`) + kronolojik günlük metin logları.
  - Uzun sohbetlerde eski mesajları otomatik özetleyerek hafızayı korur ve token maliyetini düşürür.
- **Erişim Kontrolü & Spam Koruması**:
  - Kişi başı kayan pencereli hız limiti (rate limit), günlük görsel/TTS kotaları, sohbet başı sıralı işlem kuyruğu (race condition koruması), kara liste (blacklist), izin listesi (whitelist) ve bakım modu.
- **Şifreli Web Yönetim Paneli**:
  - Canlı QR kod & eşleştirme kodu, anlık istatistikler ve 14 günlük aktivite grafiği, sohbet geçmişi inceleme/temizleme, canlı model/prompt/kota ayarları, erişim kuralları ve SSE tabanlı canlı log akışı.

---

## Hızlı Kurulum

### 1. Gereksinimler
- **Node.js 20+** (önerilen: Node 22)
- En az bir AI API anahtarı (önerilen: [Google AI Studio](https://aistudio.google.com/) üzerinden `GEMINI_API_KEY`)
- *(İsteğe bağlı)* WhatsApp sesli mesaj (PTT OGG/Opus) dönüşümü için `ffmpeg` (yüklü değilse otomatik olarak standart WAV ses dosyası gönderir; Docker imajında hazır gelir).

### 2. Kurulum ve Yapılandırma
```bash
git clone https://github.com/fenokingtr/FenoAI_WhatsAppBOT.git
cd FenoAI_WhatsAppBOT
npm install
cp .env.example .env
```

`.env` dosyasını açıp en azından şu alanları doldurun:
```env
GEMINI_API_KEY=buraya_api_anahtariniz
ADMIN_NUMBERS=905551234567
ADMIN_PASSWORD=guclu_bir_panel_sifresi
```

### 3. Başlatma
```bash
npm start
```
- **Terminal**: QR kod doğrudan terminalde görünür.
- **Web Paneli**: Tarayıcıdan `http://127.0.0.1:3000` adresine gidip `ADMIN_PASSWORD` ile giriş yapabilir, QR kodu buradan da tarayabilirsiniz.

---

## Docker ile Çalıştırma

```bash
cp .env.example .env
# .env dosyasını düzenleyin
docker compose up -d --build
docker compose logs -f
```

## PM2 ile Çalıştırma

```bash
npm install -g pm2
pm2 start ecosystem.config.cjs
pm2 logs fenoai-bot
```

---

## WhatsApp Komutları

### Kullanıcı Komutları
| Komut | Açıklama |
| ----- | -------- |
| `/yardim` | Tüm komutları listeler |
| `/ciz <açıklama>` | Yapay zeka ile görsel üretip doğrudan gönderir |
| `/ses <metin>` | Metni sesli mesaja (TTS) çevirir |
| `/sesli ac` / `/sesli kapat` | Bu sohbet için otomatik sesli yanıtı açar/kapatır |
| `/ara <soru>` | Google Arama destekli ve kaynaklı güncel yanıt verir |
| `/ozet` | Sohbetin mevcut hafıza özetini gösterir |
| `/sifirla` | Bu sohbetin hafızasını ve özetini temizler |
| `/profil` | Günlük mesaj/görsel/TTS kullanım kotasını gösterir |

Doğal dilde de net görsel istekleri desteklenir (ör. `resim oluştur: gün batımında kapadokya`). Normal cümlelerdeki "çizgi film" veya "image" gibi kelimeler yanlışlıkla görsel üretimini tetiklemez.

### Yönetici Komutları (`ADMIN_NUMBERS`)
| Komut | Açıklama |
| ----- | -------- |
| `/admin durum` | Çalışma süresi, RAM, aktif model ve günlük istatistikler |
| `/admin model <sağlayıcı/model>` | Aktif AI sağlayıcısını/modelini canlı değiştirir |
| `/admin arama ac\|kapat` | Google Arama desteğini açar/kapatır |
| `/admin prompt <metin\|sifirla>` | Bot kişiliğini canlı günceller |
| `/admin engelle <numara>` | Kullanıcıyı veya grubu kara listeye alır |
| `/admin kaldir <numara>` | Kara/izin liste kuralını kaldırır |
| `/admin izin <numara\|bu>` | Kullanıcıyı veya bulunulan grubu izin listesine ekler |
| `/admin mod acik\|izinli` | Herkese açık veya yalnızca izin listesi moduna geçer |
| `/admin duraklat` / `/admin devam` | Botu bakım moduna alır / tekrar açar |
| `/admin temizle` | Süresi dolmuş medya dosyalarını hemen temizler |

---

## Proje Yapısı

```text
FenoAI_WhatsAppBOT/
├── src/
│   ├── index.js                # Ana giriş noktası & güvenli kapatma
│   ├── config.js               # Ortam değişkenleri + canlı ayar katmanı
│   ├── logger.js               # Pino + SSE log akışı + günlük metin logları
│   ├── db/database.js          # Gömülü SQLite (sql.js) veritabanı
│   ├── ai/
│   │   ├── index.js            # Çoklu AI sağlayıcı yöneticisi
│   │   ├── gemini.js           # Resmi @google/genai (sohbet, arama, görsel, medya, TTS)
│   │   ├── openaiCompatible.js # OpenAI & OpenRouter sağlayıcısı
│   │   ├── anthropic.js        # Anthropic Claude sağlayıcısı
│   │   └── audio.js            # PCM->WAV ve ffmpeg OGG/Opus PTT dönüştürücü
│   ├── whatsapp/
│   │   ├── client.js           # Baileys istemcisi (QR, Pairing Code, auto-reconnect)
│   │   └── format.js           # WhatsApp biçimlendirme, bölme ve mesaj ayrıştırıcı
│   ├── services/
│   │   ├── media.js            # Tek indirmeli medya yönetimi & otomatik temizlik
│   │   ├── accessControl.js    # Admin, blacklist/whitelist, rate limit, kota, kuyruk
│   │   └── memory.js           # SQLite sohbet hafızası & otomatik özetleme
│   ├── bot/
│   │   ├── triggers.js         # DM/Grup hibrit tetikleme & görsel niyet algılama
│   │   ├── commands.js         # Kullanıcı ve admin komut yönlendiricisi
│   │   └── handler.js          # Ana mesaj işleme hattı
│   └── web/
│       ├── server.js           # Şifreli Express API + SSE sunucusu
│       └── public/             # Web Yönetim Paneli arayüzü
├── test/                       # Otomatik birim & entegrasyon testleri (npm test)
├── Dockerfile
├── docker-compose.yml
├── ecosystem.config.cjs
└── .env.example
```

---

## Testleri Çalıştırma

```bash
npm test
```

## İletişim & Lisans

- Geliştirici: **FenoKingTR | Bedrettin Kökcü**
- GitHub: https://github.com/fenokingtr
- E-posta: bedrettinkokcu@gmail.com
- Lisans: **AGPL-3.0** (detaylar için `LICENSE` dosyasına bakın).
