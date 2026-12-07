FROM node:24-alpine

RUN apk add --no-cache tzdata \
 && mkdir -p /data && chown node:node /data

ENV NODE_ENV=production \
    TZ=America/Sao_Paulo \
    DATA_DIR=/data \
    PORT=3000

WORKDIR /app
COPY package.json server.js reset-senha.js restaurar-backup.js ./
COPY src ./src
COPY public ./public

USER node
VOLUME /data
EXPOSE 3000

HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:3000/api/me >/dev/null || exit 1

CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
