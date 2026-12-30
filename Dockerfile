FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm ci --prefix backend
RUN NEXT_OUTPUT=export npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=::
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/src/engine ./src/engine
COPY --from=build /app/backend ./backend
COPY --from=build /app/out ./out
WORKDIR /app/backend
# Set SERVICE_ROLE separately on each of the five Railway services.
# Only agent gets a public domain; private listeners still require INTERNAL_TOKEN.
CMD ["node", "--import", "tsx", "service.ts"]
