"""Read explicitly supplied inputs. Only public HTML adapters can opt into HTTP."""

from __future__ import annotations

from urllib.parse import urlsplit

from storagemon.adapters.base import Adapter, SourceError, SourceLayoutChanged
from storagemon.http import PoliteClient, ensure_ok


class DocumentAdapter(Adapter):
    def documents(self) -> dict:
        docs = self.params.get("documents", {})
        if not isinstance(docs, dict):
            raise SourceError("documents must be a mapping")
        return docs

    def required(self, key: str):
        docs = self.documents()
        if key not in docs:
            raise SourceError(f"missing documents.{key}")
        return docs[key]

    def html(self, client: PoliteClient) -> str:
        if "html" in self.documents():
            body = self.required("html")
            if not isinstance(body, str):
                raise SourceLayoutChanged("documents.html must be text")
            return body
        url = self.params.get("url")
        if not isinstance(url, str):
            raise SourceError("supply documents.html or a public HTTPS url")
        parts = urlsplit(url)
        if parts.scheme != "https" or not parts.hostname or parts.username is not None:
            raise SourceError("expected a public HTTPS URL without credentials")
        return ensure_ok(client.get(url)).text

    @property
    def facility_key(self) -> str:
        return self.params.get("facility_key") or self.source_key
