FROM node:20-bookworm-slim AS builder
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/web/package.json apps/web/tsconfig.json ./apps/web/

RUN if [ -f package-lock.json ]; then npm ci --workspaces; else npm install --workspaces; fi

COPY packages/shared/src ./packages/shared/src
COPY apps/web ./apps/web

RUN npm --workspace=@codementor/shared run build && npm --workspace=@codementor/web run build

FROM nginx:1.27-alpine AS runner
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html

RUN printf '%s\n' \
  'server {' \
  '  listen 3000;' \
  '  server_name _;' \
  '  client_max_body_size 30m;' \
  '  root /usr/share/nginx/html;' \
  '  index index.html;' \
  '' \
  '  location /api/ {' \
  '    proxy_pass http://api:4000/api/;' \
  '    proxy_http_version 1.1;' \
  '    proxy_set_header Host $host;' \
  '    proxy_set_header X-Real-IP $remote_addr;' \
  '    proxy_set_header Connection "";' \
  '    proxy_buffering off;' \
  '    proxy_cache off;' \
  '    proxy_read_timeout 1h;' \
  '  }' \
  '' \
  '  location / {' \
  '    try_files $uri $uri/ /index.html;' \
  '  }' \
  '}' > /etc/nginx/conf.d/default.conf

EXPOSE 3000
CMD ["nginx", "-g", "daemon off;"]
