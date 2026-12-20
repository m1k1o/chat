# syntax=docker/dockerfile:1

#
# Install production dependencies
#
FROM oven/bun:1-alpine AS build

WORKDIR /usr/src/app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

#
# Runtime image
#
FROM oven/bun:1-alpine

WORKDIR /usr/src/app

ENV NODE_ENV=production \
    MAX_HTTP_BUFFER_SIZE_MB=1 \
    PORT=80

COPY --from=build /usr/src/app/node_modules ./node_modules
COPY server.ts LICENSE ./
COPY html ./html

EXPOSE 80

# The bun image does not ship curl, so the health check uses bun itself.
HEALTHCHECK --interval=60s --timeout=10s --start-period=5s --retries=10 \
    CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT || 80)).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

# Runs as root (like the previous node based image), so binding port 80 works.
CMD ["bun", "server.ts"]
