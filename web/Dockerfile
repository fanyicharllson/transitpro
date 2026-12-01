# TransitPro dashboard + gateway (nginx). Build from the repository root:
#   docker build -f web/Dockerfile -t transitpro-web .
FROM node:22-bookworm-slim AS build
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci --no-audit --no-fund
COPY contracts ../contracts
COPY web ./
RUN npm run build

# Runs without root on port 8080
FROM nginxinc/nginx-unprivileged:1.29-alpine
# API_HOST = where the API is (one name can stand for several copies of the server)
ENV API_HOST=server:4000 DNS_RESOLVER=127.0.0.11
COPY web/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/ >/dev/null || exit 1
