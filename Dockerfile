FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY services/product/src services/product/src
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && mkdir storage && chown node:node storage
COPY --from=build /app/dist dist
COPY services/product/samples services/product/samples
USER node
CMD ["node", "dist/services/product/src/main.js"]
