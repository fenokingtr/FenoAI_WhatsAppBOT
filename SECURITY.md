# Security Policy

## Desteklenen Sürümler

| Sürüm | Destek Durumu |
| ----- | ------------- |
| 3.0.x | Destekleniyor |
| < 3.0 | Desteklenmiyor |

## Güvenlik En İyi Uygulamaları

- **API Anahtarları**: `.env` dosyası `.gitignore` içindedir; anahtarlarınızı asla Git deposuna eklemeyin. Yapılandırma için `.env.example` dosyasını kopyalayın.
- **Web Yönetim Paneli**: `ADMIN_PASSWORD` için güçlü ve benzersiz bir şifre belirleyin. Paneli yalnızca yerel ağda kullanıyorsanız `WEB_HOST=127.0.0.1` olarak bırakın; dış ağa açacaksanız mutlaka HTTPS ters vekil (Nginx/Caddy) arkasında çalıştırın.
- **WhatsApp Oturumu**: `data/auth/` klasörü aktif WhatsApp oturum anahtarlarınızı içerir; bu dizini kimseyle paylaşmayın.

## Güvenlik Açığı Bildirimi

Bir güvenlik açığı tespit ederseniz lütfen herkese açık Issue açmak yerine doğrudan proje geliştiricisiyle iletişime geçin:
- E-posta: bedrettinkokcu@gmail.com
- GitHub: https://github.com/fenokingtr/FenoAI_WhatsAppBOT
