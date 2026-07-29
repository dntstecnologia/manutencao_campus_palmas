FROM node:22-bookworm-slim@sha256:8607a9064d4a571140998ae9e52a3b3fcf9cff361d04642d5971e6cd76d39e27
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 \
    && rm -rf /var/lib/apt/lists/* \
    && npm ci --omit=dev \
    && npm cache clean --force
COPY src ./src
COPY public ./public
RUN mkdir -p /app/runtime /app/evidence \
    && chown -R node:node /app \
    && chmod 0700 /app/evidence
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]
