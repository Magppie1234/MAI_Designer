# converter-service/Dockerfile
# Self-contained DWG -> DXF microservice: builds LibreDWG (GNU, free, open source)
# from a release tarball and serves it over HTTP. No third-party image, no login,
# client files never leave the container.
#
# Build:  docker build -t magppie-dwg-converter .
# Run:    docker run -p 8080:8080 magppie-dwg-converter
# Test:   curl --data-binary @plan.dwg http://localhost:8080/ > plan.dxf

FROM node:20-bookworm-slim AS build

# Toolchain to compile LibreDWG
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential autoconf automake libtool pkg-config texinfo \
      curl xz-utils ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Pin a LibreDWG release. R2007 (AC1021) and newer are supported by recent versions.
# Bump this to the latest release from https://ftp.gnu.org/gnu/libredwg/ as needed.
ARG LIBREDWG_VERSION=0.13.3
RUN curl -fsSL "https://ftp.gnu.org/gnu/libredwg/libredwg-${LIBREDWG_VERSION}.tar.xz" -o /tmp/libredwg.tar.xz \
 && mkdir -p /tmp/libredwg && tar -xf /tmp/libredwg.tar.xz -C /tmp/libredwg --strip-components=1 \
 && cd /tmp/libredwg \
 && ./configure --disable-bindings --disable-shared --enable-static \
 && make -j"$(nproc)" \
 && make install \
 && ldconfig \
 && dwg2dxf --version || true

WORKDIR /app
COPY server.mjs .

EXPOSE 8080
ENV PORT=8080
CMD ["node", "server.mjs"]
