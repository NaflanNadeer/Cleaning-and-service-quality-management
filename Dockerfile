FROM node:24-bookworm-slim
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && mkdir /data && chown node:node /data
ENV NODE_ENV=production SITEOPS_DB=/data/siteops.sqlite
USER node
VOLUME ["/data"]
EXPOSE 3000
CMD ["npm", "start"]
