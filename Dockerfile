FROM node:20-bookworm AS frontend-build
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM node:20-bookworm AS media-build
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /build/backend-node
COPY backend-node/package.json backend-node/package-lock.json ./
RUN npm ci --omit=dev
COPY backend-node/ ./

FROM maven:3.9.9-eclipse-temurin-21 AS spring-build
WORKDIR /build/backend-spring
COPY backend-spring/pom.xml ./
COPY backend-spring/.mvn/ .mvn/
COPY backend-spring/mvnw ./
RUN chmod +x mvnw
RUN ./mvnw -q -DskipTests dependency:go-offline
COPY backend-spring/src/ ./src/
RUN ./mvnw -q -DskipTests package

FROM node:20-bookworm-slim AS runtime
RUN apt-get update \
  && apt-get install -y --no-install-recommends bash openjdk-21-jre-headless dumb-init \
  && npm install -g serve@14.2.4 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3001
ENV LISTEN_IP=0.0.0.0
ENV SPRING_API_URL=http://127.0.0.1:8080
ENV ANNOUNCED_ADDRESS=localhost
ENV RTC_MIN_PORT=40000
ENV RTC_MAX_PORT=40100

COPY --from=frontend-build /build/frontend/build ./frontend-build
COPY --from=media-build /build/backend-node ./backend-node
COPY --from=spring-build /build/backend-spring/target/meetwave-backend-1.0.0.jar ./backend-spring/app.jar
COPY scripts/docker-start.sh ./scripts/docker-start.sh

RUN chmod +x /app/scripts/docker-start.sh

EXPOSE 3000 3001 8080
EXPOSE 40000-40100/tcp
EXPOSE 40000-40100/udp

ENTRYPOINT ["dumb-init", "--"]
CMD ["bash", "/app/scripts/docker-start.sh"]
