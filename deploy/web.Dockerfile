# Phase 49 (M0) — production image (authored here, built on the restaurant machine).
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY packages/money/package.json packages/money/
COPY packages/billing/package.json packages/billing/
COPY packages/config/package.json packages/config/
COPY packages/validators/package.json packages/validators/
COPY packages/settings-engine/package.json packages/settings-engine/
COPY packages/theme-tokens/package.json packages/theme-tokens/
RUN npm ci --include-workspace-root

FROM node:20-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=builder /app ./
EXPOSE 3000
CMD ["npm", "run", "start"]
