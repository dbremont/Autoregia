# Pinned Redlib release built into a minimal local image.
# The official release is a static musl binary; verify its checksum before use.
FROM alpine:3.19

ARG REDLIB_VERSION=v0.40.0
ARG REDLIB_TARGET=x86_64-unknown-linux-musl
ARG REDLIB_SHA256=1eb009a0f5079183bdd8f47832f491b9fc87c4e50214ff145371357f58934c7e

RUN apk add --no-cache ca-certificates curl
RUN curl -fsSL \
      "https://github.com/redlib-org/redlib/releases/download/${REDLIB_VERSION}/redlib-${REDLIB_TARGET}.tar.gz" \
      -o /tmp/redlib.tar.gz \
 && echo "${REDLIB_SHA256}  /tmp/redlib.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/redlib.tar.gz -C /usr/local/bin \
 && rm -f /tmp/redlib.tar.gz \
 && adduser --home /nonexistent --no-create-home --disabled-password redlib

USER redlib
EXPOSE 8080

HEALTHCHECK --interval=1m --timeout=3s \
  CMD wget -q --spider http://127.0.0.1:8080/settings || exit 1

CMD ["redlib"]
