FROM node:24-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM dependencies AS migrate
COPY db ./db
COPY scripts/migrate.ts ./scripts/migrate.ts
CMD ["npm", "run", "db:migrate"]

FROM dependencies AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build
FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
RUN addgroup -S supply && adduser -S supply -G supply
COPY --from=build --chown=supply:supply /app/.next/standalone ./
COPY --from=build --chown=supply:supply /app/.next/static ./.next/static
COPY --from=build --chown=supply:supply /app/public ./public
USER supply
EXPOSE 3000
CMD ["node", "server.js"]
