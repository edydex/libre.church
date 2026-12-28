# One practice church. Build it from the top of the repository:
#   docker build -f sandbox/online/Dockerfile -t libre-church-sandbox .
FROM node:24-trixie-slim AS made
RUN mkdir /work /sandbox-data && chown node:node /work /sandbox-data
USER node
WORKDIR /work
ENV NEXT_TELEMETRY_DISABLED=1
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --no-audit --no-fund --loglevel=error
COPY --chown=node:node server/package.json server/package-lock.json server/
COPY --chown=node:node server/packages server/packages
RUN cd server && npm ci --legacy-peer-deps --no-audit --no-fund --loglevel=error
COPY --chown=node:node sandbox/package.json sandbox/package-lock.json sandbox/
RUN cd sandbox && npm ci --omit=dev --no-audit --no-fund --loglevel=error
COPY --chown=node:node index.html vite.config.js vite.show.config.js ./
COPY --chown=node:node public public
COPY --chown=node:node vendor vendor
COPY --chown=node:node src src
COPY --chown=node:node show show
COPY --chown=node:node server/next.config.ts server/next-env.d.ts server/tsconfig.json server/
COPY --chown=node:node server/public server/public
COPY --chown=node:node server/src server/src
COPY --chown=node:node sandbox/sandbox.mjs sandbox/
COPY --chown=node:node sandbox/lib sandbox/lib
COPY --chown=node:node sandbox/seed sandbox/seed
COPY --chown=node:node sandbox/online/places.mjs sandbox/online/prepare.mjs sandbox/online/
RUN node sandbox/online/prepare.mjs

FROM node:24-trixie-slim
# pg_dump and pg_restore: how a church is kept while it sleeps.
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client-17 && rm -rf /var/lib/apt/lists/* /usr/local/lib/node_modules/npm /opt/yarn*
WORKDIR /work
COPY --from=made --chown=node:node /sandbox-data /sandbox-data
COPY --from=made /work/sandbox/node_modules sandbox/node_modules
COPY --from=made /work/node_modules/qrcode-generator node_modules/qrcode-generator
COPY sandbox/sandbox.mjs sandbox/
COPY sandbox/lib sandbox/lib
COPY sandbox/pages sandbox/pages
COPY sandbox/seed sandbox/seed
COPY sandbox/online/*.mjs sandbox/online/
RUN chown node:node /work
USER node
ENV NODE_ENV=production
EXPOSE 8080 8090
CMD ["node", "sandbox/online/server.mjs"]
