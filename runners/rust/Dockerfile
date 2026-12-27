FROM rust:1-trixie

RUN useradd -m -u 10001 -s /bin/bash runner
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

USER runner
WORKDIR /tmp
ENV HOME=/tmp \
    TMPDIR=/tmp
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]