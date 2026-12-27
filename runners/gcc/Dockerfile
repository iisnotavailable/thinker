FROM gcc:16-trixie

RUN useradd -m -u 10001 -s /bin/bash runner
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

USER runner
WORKDIR /tmp
ENV HOME=/tmp
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]