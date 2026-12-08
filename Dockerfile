FROM node:26-alpine AS build
WORKDIR /app
COPY package.json ./
COPY client/package.json client/package.json
RUN cd client && npm install --no-audit --no-fund
COPY client ./client
RUN cd client && npm run build

FROM node:26-alpine AS runtime
WORKDIR /app
RUN echo "os-refresh 2026-12-08" && apk upgrade --no-cache
ENV NODE_ENV=production
ENV PORT=3000
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server ./server
COPY --from=build /app/client/dist ./client/dist
RUN mkdir -p /app/data/uploads && chown -R node:node /app
USER node
EXPOSE 3000
CMD ["node", "server/index.js"]
