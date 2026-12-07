FROM node:22-alpine
WORKDIR /app
RUN npm install -g tsx@4 && npm install pg@8
COPY packages/core/src ./packages/core/src
COPY services/traffic/src ./services/traffic/src
ENV NODE_ENV=production
EXPOSE 8090
ENV NODE_PATH=/app/node_modules
CMD ["tsx", "services/traffic/src/server.ts"]
