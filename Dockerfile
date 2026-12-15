# ── dependency stage ─────────────────────────────────────────────────────────
# Collect every requirements file into one list in a throwaway stage. The final
# stage copies only the resulting list, so `pip install` stays cached across
# code-only rebuilds — a source change no longer reinstalls the world.
FROM python:3.12-slim AS reqs
WORKDIR /src
COPY . .
# Skip desktop-input libraries (evdev/pynput/python-xlib): they are only needed
# by the collectors that run on the desktop host, not by the servers inside the
# container. The semantic atlas's ML deps live in requirements-semantic.txt,
# which this deliberately does not match.
RUN find . -name requirements.txt | xargs cat \
    | grep -vE '^\s*(#|$)' \
    | grep -vE '^(evdev|pynput|python-xlib)' \
    | sort -u > /tmp/requirements.txt

# ── runtime ─────────────────────────────────────────────────────────────────
FROM python:3.12-slim
WORKDIR /srv

COPY --from=reqs /tmp/requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt

# The IVS embedding model is owned by the heavy CTES runtime
# (Dockerfile.ctes-runtime), not by the application image. App-only deployments
# carry no model and fall back to lexical scoring.
COPY . .

ENV PYTHONUNBUFFERED=1
EXPOSE 8080
CMD ["python", "app/app.py"]
