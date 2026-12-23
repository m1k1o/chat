# syntax=docker/dockerfile:1

#
# Single-stage image: the server has no runtime dependencies.
#
FROM oven/bun:1-alpine

WORKDIR /usr/src/app

# Files up to 10 MB actually pass now (was 1).
ENV NODE_ENV=production \
    MAX_HTTP_BUFFER_SIZE_MB=10 \
    PORT=80

COPY server.ts render.ts LICENSE ./
COPY html ./html

EXPOSE 80

# The bun image does not ship curl, so the health check uses bun itself.
HEALTHCHECK --interval=60s --timeout=10s --start-period=5s --retries=10 \
    CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT || 80)).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

# Runs as root (like the previous node based image), so binding port 80 works.
CMD ["bun", "server.ts"]
