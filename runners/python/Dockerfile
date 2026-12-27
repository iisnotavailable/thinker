FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN useradd --create-home --uid 1001 runner
WORKDIR /app
COPY entrypoint.py /app/entrypoint.py
RUN chown -R runner:runner /app

USER runner

CMD ["python3", "/app/entrypoint.py"]
