# One image per MCP server. Build it with the build script, which tags it mcp-agents/<server>:
#   npm run build -- --only wikipedia --docker
# or by hand:
#   docker build --build-arg SERVER=wikipedia --build-arg PORT=3101 -t mcp-agents/wikipedia .
# It serves MCP over Streamable HTTP at http://<host>:<port>/mcp. The language model (Ollama) runs outside it.
FROM node:24-slim AS build
ARG SERVER
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY scripts ./scripts
COPY shared ./shared
COPY servers ./servers
RUN test -n "$SERVER" || (echo "Set --build-arg SERVER=<name>" && exit 1) \
  && node scripts/build.mjs --only "$SERVER"

FROM node:24-slim
ARG SERVER
ARG PORT=3100
WORKDIR /app
ENV NODE_ENV=production \
    MCP_TRANSPORT=http \
    MCP_HOST=0.0.0.0 \
    MCP_PORT=${PORT}
COPY --from=build --chown=node:node /build/dist/${SERVER} ./
USER node
EXPOSE ${PORT}
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.MCP_PORT + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "index.mjs"]
