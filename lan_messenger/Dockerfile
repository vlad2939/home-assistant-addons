FROM node:24-alpine

WORKDIR /app

# Copy production package manifests and install runtime dependencies (no native build tools needed)
COPY app/package.json ./package.json
COPY app/shared ./shared
COPY app/server ./server
COPY app/public ./public

RUN npm install --omit=dev --no-audit --no-fund

COPY run.sh /run.sh
RUN chmod a+x /run.sh

ENV NODE_ENV=production
ENV PORT=8086
ENV HOST=0.0.0.0
ENV DATA_DIR=/data
ENV STATIC_DIR=/app/public

EXPOSE 8086

CMD [ "/run.sh" ]
