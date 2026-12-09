FROM alpine:latest
COPY moltnet /usr/local/bin/moltnet
USER 10001:10001
WORKDIR /data
ENTRYPOINT ["/usr/local/bin/moltnet"]
CMD ["start","--config","/data/Moltnet"]
