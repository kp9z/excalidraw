# Stage 1: Build
FROM node:20-alpine AS builder

ARG VITE_APP_GOOGLE_CLIENT_ID
ENV VITE_APP_GOOGLE_CLIENT_ID=$VITE_APP_GOOGLE_CLIENT_ID

WORKDIR /app
COPY package.json yarn.lock .yarnrc.yml ./
COPY .yarn ./.yarn
COPY packages ./packages
COPY excalidraw-app ./excalidraw-app
COPY public ./public
COPY scripts ./scripts

RUN yarn install --immutable
RUN yarn build

# Stage 2: Serve
FROM nginx:alpine

COPY --from=builder /app/excalidraw-app/build /usr/share/nginx/html

# SPA routing: serve index.html for all routes
RUN printf 'server {\n  listen 8080;\n  root /usr/share/nginx/html;\n  index index.html;\n  location / {\n    try_files $uri $uri/ /index.html;\n  }\n}\n' \
    > /etc/nginx/conf.d/default.conf

EXPOSE 8080
