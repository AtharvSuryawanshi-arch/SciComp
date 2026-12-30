# Build context is the repository root.
FROM node:22-alpine AS deps

WORKDIR /app/web

COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM deps AS dev

WORKDIR /app/web
COPY shared /app/shared
COPY api/openapi.yaml /app/api/openapi.yaml
COPY web/ /app/web

EXPOSE 5173
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]

FROM deps AS build

WORKDIR /app/web
ARG VITE_CONTACT_EMAIL=matrix@example.org
ENV VITE_CONTACT_EMAIL=$VITE_CONTACT_EMAIL
COPY shared /app/shared
COPY web/ /app/web
RUN npm run build

FROM nginx:1.27-alpine AS prod

RUN rm -f /etc/nginx/conf.d/default.conf && mkdir -p /etc/nginx/snippets /etc/nginx/templates
COPY deploy/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY deploy/nginx/proxy.inc /etc/nginx/snippets/matrix-proxy.inc
COPY deploy/nginx/security-headers.inc /etc/nginx/snippets/matrix-security-headers.conf
COPY deploy/nginx/realip.conf /etc/nginx/snippets/matrix-realip.conf
COPY --from=build /app/web/dist /usr/share/nginx/html

ENV PORT=80
ENV API_UPSTREAM=api:8000

EXPOSE 80
