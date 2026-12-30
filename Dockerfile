FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm ci --prefix backend && npm run bundle --prefix backend
RUN NEXT_OUTPUT=export npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=::
COPY --from=build /app/backend/dist ./backend/dist
COPY --from=build /app/out ./out
WORKDIR /app/backend
# Set SERVICE_ROLE separately on each of the five Railway services.
# Only agent gets a public domain; private listeners still require INTERNAL_TOKEN.
CMD ["node", "dist/service.mjs"]
