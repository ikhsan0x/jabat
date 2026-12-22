# Runs the relay. Build it from the root of the repository:
#   docker build -f packages/relay/Dockerfile -t jabat-relay .

FROM node:24-alpine AS build
WORKDIR /repo
# The exact version comes from the packageManager field.
RUN npm install --global pnpm@12
COPY . .
RUN pnpm install --frozen-lockfile \
  && pnpm --filter "@jabat/relay..." run build \
  && pnpm --filter @jabat/relay deploy --prod --legacy /app

FROM node:24-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787
COPY --from=build /app /app
USER node
EXPOSE 8787
HEALTHCHECK CMD wget -q -O /dev/null "http://127.0.0.1:$PORT/health"
CMD ["node", "/app/dist/cli.js"]
