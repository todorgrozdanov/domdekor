FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY api ./api
COPY web ./web
RUN npm run build

FROM node:26-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8030
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && useradd --uid 10001 --create-home domdekor
COPY --from=build /app/dist ./dist
COPY sql ./sql
COPY tools/admin-password.cjs ./tools/admin-password.cjs
USER 10001
EXPOSE 8030
CMD ["node", "dist/api/main.js"]
