# Build stage: needs dev dependencies (vite, typescript) to build.
FROM node:22-alpine AS build
RUN apk add --no-cache openssl
WORKDIR /app

# Everything npm ci needs: manifests, the workspace manifest and the vendored SDK.
COPY package.json package-lock.json ./
COPY extensions/mulla-pay/package.json extensions/mulla-pay/package.json
COPY vendor ./vendor
RUN npm ci

COPY . .
RUN npx prisma generate && npm run build && npm prune --omit=dev

# Runtime stage: production dependencies and the build only.
FROM node:22-alpine
RUN apk add --no-cache openssl
WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
COPY --from=build /app/prisma ./prisma

EXPOSE 3000
# Server up and database reachable (see app/routes/healthz.tsx). busybox wget ships with alpine.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/healthz > /dev/null || exit 1
# Applies migrations (prisma migrate deploy), then starts the server.
CMD ["npm", "run", "docker-start"]
