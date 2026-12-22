# Stage 1: Install production dependencies only
FROM node:16.13.0-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Stage 2: Minimal hardened runtime image
FROM node:16.13.0-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

# Patch Alpine OS packages and remove unused package managers to reduce attack surface
RUN apk upgrade --no-cache && \
    rm -rf /usr/local/lib/node_modules/npm \
           /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm \
           /usr/local/bin/npx \
           /usr/local/bin/corepack \
           /usr/local/bin/yarn \
           /usr/local/bin/yarnpkg \
           /opt/yarn*

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src

# Run as non-root user for container security best practices
USER node
EXPOSE 3000

CMD ["node", "src/server.js"]
