FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY index.html tsconfig.json vite.config.ts ./
COPY public/invoicing.svg public/*-LICENSE.txt public/
COPY src/ src/
COPY server/ server/
COPY tests/ tests/
RUN npm test && npm run build

FROM node:24-alpine
WORKDIR /app
COPY --from=build /app/dist dist/
COPY --from=build /app/server server/
COPY package.json ./
USER node
EXPOSE 8080
CMD ["node", "server/start.ts"]
