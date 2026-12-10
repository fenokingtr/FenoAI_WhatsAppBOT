FROM node:22-slim

# Install ffmpeg for native WhatsApp OGG/Opus voice note (PTT) transcoding
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY .env.example ./

RUN mkdir -p data logs uploads

ENV NODE_ENV=production
ENV WEB_HOST=0.0.0.0
ENV WEB_PORT=3000

EXPOSE 3000

CMD ["node", "src/index.js"]
