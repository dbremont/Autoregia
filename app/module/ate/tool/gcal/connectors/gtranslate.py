"""Google Cloud Translation connector — the Translation v2 (Basic) API.

A system connector, not an integration: it establishes the authenticated,
metered channel to Google Translation and exposes its actions. Orchestrating
what to translate stays in CTES.

Auth is an API key sent in ``X-goog-api-key`` (never in the URL, so it cannot
leak into execution logs). Basic v2 meters characters: the first 500k per
month are free, then $20 per million. ``max_chars`` guards a single call and
every result reports the characters sent.
"""
import json
import urllib.parse

import base

ID = "gtranslate"
NAME = "Google Cloud Translation"
SUMMARY = "Translate and detect language through the Translation v2 (Basic) API."
TYPE = "translation-api"
AUTH_SCHEME = "api_key"
STATUS = "live"

DEFAULT_ENDPOINT = "https://translation.googleapis.com/language/translate/v2"

SETUP_SCHEMA = [
    {"name": "endpoint", "type": "text", "required": False, "default": DEFAULT_ENDPOINT,
     "description": "Translation v2 endpoint"},
    {"name": "timeout_s", "type": "number", "required": False, "default": 30,
     "description": "per-request timeout in seconds"},
    {"name": "max_chars", "type": "number", "required": False, "default": 5000,
     "description": "reject a single call longer than this (cost guard)"},
]
CREDENTIALS_SCHEMA = [
    {"name": "api_key", "type": "password", "required": True, "default": "",
     "description": "Google Cloud API key with Translation enabled"},
]

ACTIONS = [
    {"id": "translate", "kind": "action", "summary": "translate text into a target language",
     "params": [
         {"name": "text", "type": "text", "required": True, "default": "",
          "description": "text to translate"},
         {"name": "target", "type": "text", "required": True, "default": "en",
          "description": "target language code (e.g. en, es, ca, de)"},
         {"name": "source", "type": "text", "required": False, "default": "",
          "description": "source language code; omit to auto-detect"},
         {"name": "format", "type": "select", "required": False, "default": "text",
          "description": "text or html", "options": ["text", "html"]},
     ]},
    {"id": "detect", "kind": "search", "summary": "detect the language of text",
     "params": [
         {"name": "text", "type": "text", "required": True, "default": "",
          "description": "text whose language to detect"},
     ]},
    {"id": "languages", "kind": "search", "summary": "list supported languages",
     "params": [
         {"name": "target", "type": "text", "required": False, "default": "en",
          "description": "language in which to return the names"},
     ]},
]


class Handler(base.Connector):
    ID = ID
    NAME = NAME
    SUMMARY = SUMMARY
    TYPE = TYPE
    AUTH_SCHEME = AUTH_SCHEME
    STATUS = STATUS
    SETUP_SCHEMA = SETUP_SCHEMA
    CREDENTIALS_SCHEMA = CREDENTIALS_SCHEMA

    def actions(self):
        return ACTIONS

    # ── internals ──
    def _endpoint(self, connection):
        settings = connection.get("settings") or {}
        return (settings.get("endpoint") or DEFAULT_ENDPOINT).strip().rstrip("/")

    def _headers(self, connection):
        key = ((connection.get("credentials") or {}).get("api_key") or "").strip()
        if not key:
            raise base.AdapterError("api_key is required", kind=base.BAD_PARAMS)
        return {"Content-Type": "application/json", "X-goog-api-key": key}

    def _call(self, connection, method, url, body=None, transport=None):
        settings = connection.get("settings") or {}
        out = base.http_request(
            method, url,
            headers=self._headers(connection),
            body=json.dumps(body) if body is not None else None,
            timeout_s=int(settings.get("timeout_s") or 30),
            transport=transport)
        payload = None
        try:
            payload = json.loads(out["body"]) if out["body"] else {}
        except ValueError:
            payload = {}
        if not out["ok"]:
            message = ((payload.get("error") or {}).get("message")
                       or f"{method} {url} → {out['status']}")
            raise base.AdapterError(message, kind=self.classify(out),
                                    status=out["status"])
        return out, payload

    def _guard(self, connection, text):
        if not (text or "").strip():
            raise base.AdapterError("text is required", kind=base.BAD_PARAMS)
        settings = connection.get("settings") or {}
        limit = int(settings.get("max_chars") or 0)
        if limit and len(text) > limit:
            raise base.AdapterError(
                f"text is {len(text)} chars, over max_chars={limit}",
                kind=base.BAD_PARAMS)
        return len(text)

    # ── lifecycle ──
    def test(self, connection, transport=None):
        target = "en"
        url = f"{self._endpoint(connection)}/languages?target={urllib.parse.quote(target)}"
        out, payload = self._call(connection, "GET", url, transport=transport)
        langs = ((payload.get("data") or {}).get("languages") or [])
        return {"status": out["status"], "languages": len(langs)}

    def execute(self, connection, action_id, params, transport=None):
        action = self.action(action_id)
        if not action:
            raise base.AdapterError(f"unknown action '{action_id}'",
                                    kind=base.BAD_PARAMS)
        clean, err = base.validate_fields(action["params"], params)
        if err:
            raise base.AdapterError(err, kind=base.BAD_PARAMS)
        endpoint = self._endpoint(connection)

        if action_id == "translate":
            chars = self._guard(connection, clean["text"])
            body = {"q": clean["text"], "target": clean["target"],
                    "format": (clean.get("format") or "text")}
            if clean.get("source"):
                body["source"] = clean["source"]
            out, payload = self._call(connection, "POST", endpoint, body, transport)
            tr = ((payload.get("data") or {}).get("translations") or [{}])[0]
            return {
                "status": out["status"],
                "translated_text": tr.get("translatedText") or "",
                "detected_source": tr.get("detectedSourceLanguage") or clean.get("source") or "",
                "target": clean["target"],
                "chars": chars,
            }

        if action_id == "detect":
            chars = self._guard(connection, clean["text"])
            out, payload = self._call(connection, "POST", f"{endpoint}/detect",
                                      {"q": clean["text"]}, transport)
            det = ((payload.get("data") or {}).get("detections") or [[{}]])[0][0]
            return {
                "status": out["status"],
                "language": det.get("language") or "",
                "confidence": det.get("confidence"),
                "chars": chars,
            }

        target = clean.get("target") or "en"
        url = f"{endpoint}/languages?target={urllib.parse.quote(target)}"
        out, payload = self._call(connection, "GET", url, transport=transport)
        return {"status": out["status"],
                "languages": (payload.get("data") or {}).get("languages") or []}
