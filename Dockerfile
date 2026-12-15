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

# Optional static embedding model for the IVS projection. This layer sits
# before `COPY . .` on purpose: a source-only change reuses the downloaded
# model, and the model path is in .dockerignore so the later copy cannot
# invalidate or overwrite it. When the download fails the task falls back to
# lexical scoring; the build still works.
ARG WOS_IVS_EMBED_MODEL=minishlab/potion-base-8M
ENV WOS_IVS_MODEL_DIR=/srv/app/module/wos/data/ivs-model
COPY app/module/wos/bin/fetch_ivs_model.py /srv/app/module/wos/bin/fetch_ivs_model.py
RUN python /srv/app/module/wos/bin/fetch_ivs_model.py || echo "[ivs] model download skipped; lexical fallback"

COPY . .

ENV PYTHONUNBUFFERED=1
EXPOSE 8080
CMD ["python", "app/app.py"]
