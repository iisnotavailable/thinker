FROM golang:1.27-alpine

RUN apk add --no-cache coreutils \
    && adduser -D -u 10001 -s /bin/sh runner

COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

USER runner
WORKDIR /tmp
ENV CGO_ENABLED=0 \
    GOPROXY=off \
    HOME=/tmp \
    GOCACHE=/tmp/gocache \
    GOMODCACHE=/tmp/gomodcache \
    GOPATH=/tmp/gopath
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]