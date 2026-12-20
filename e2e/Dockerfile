FROM mcr.microsoft.com/playwright:v1.66.1-noble

WORKDIR /app/web

COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY web/ ./
COPY shared /app/shared
COPY api/fixtures/heat_equation /app/fixtures/heat

ENV E2E_FIXTURE_DIR=/app/fixtures/heat

CMD ["npx", "playwright", "test"]

