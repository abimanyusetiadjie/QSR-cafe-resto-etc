# syntax=docker/dockerfile:1.7

FROM golang:1.25-alpine AS builder
WORKDIR /src

ENV GOTOOLCHAIN=auto
RUN apk add --no-cache ca-certificates git tzdata

COPY go.mod go.sum ./
RUN go mod download

COPY . .
ARG GO_BUILD_PARALLELISM=2
RUN CGO_ENABLED=0 GOOS=linux go build -p ${GO_BUILD_PARALLELISM} -trimpath -ldflags="-s -w" -o /out/server ./cmd/server \
 && CGO_ENABLED=0 GOOS=linux go build -p ${GO_BUILD_PARALLELISM} -trimpath -ldflags="-s -w" -o /out/worker ./cmd/worker \
 && CGO_ENABLED=0 GOOS=linux go build -p ${GO_BUILD_PARALLELISM} -trimpath -ldflags="-s -w" -o /out/seed ./cmd/seed

FROM alpine:3.21 AS runtime
RUN apk add --no-cache ca-certificates tzdata wget \
 && addgroup -S appgroup \
 && adduser -S appuser -G appgroup \
 && mkdir -p /app/uploads \
 && chown -R appuser:appgroup /app

WORKDIR /app
COPY --from=builder /out/server /app/server
COPY --from=builder /out/worker /app/worker
COPY --from=builder /out/seed /app/seed
COPY --from=builder /src/db/migrations /app/db/migrations

ENV TZ=Asia/Jakarta
ENV APP_ENV=production
ENV API_PORT=8080

USER appuser
EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/readyz >/dev/null 2>&1 || exit 1

CMD ["/app/server"]
