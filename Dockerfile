FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY index.html tsconfig.json vite.config.ts ./
COPY public/invoicing.svg public/*-LICENSE.txt public/
COPY src/ src/
COPY tests/ tests/
RUN npm test && npm run build

FROM nginx:stable-alpine
COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY docker/config.template /etc/invoicing.template
COPY --from=build /app/dist /srv
USER nginx
EXPOSE 8080
ENTRYPOINT ["/bin/sh", "-ec", "envsubst < /etc/invoicing.template > /tmp/config.json && exec nginx -g 'daemon off;'"]
