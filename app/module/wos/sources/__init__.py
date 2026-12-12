"""WOS source registry.

Each source is a singleton implementing :class:`wos.sources.base.Source`.
Registration is explicit (mirrors the focus-watcher backend chains): add a module
here and it is available everywhere.
"""
from __future__ import annotations

from .base import Observation, Source, now_ms, obs_id
from .arxiv import ArxivSource
from .biorxiv import BiorxivSource
from .crossref import CrossrefSource
from .gdelt import GDELTSource
from .hackernews import HackerNewsSource
from .lobsters import LobstersSource
from .mastodon import MastodonSource
from .nitter import NitterSource
from .openalex import OpenAlexSource
from .reddit_rss import RedditSource
from .redlib import RedlibSource
from .rss import RssSource

_INSTANCES = {
    HackerNewsSource.name: HackerNewsSource(),
    LobstersSource.name: LobstersSource(),
    RedditSource.name: RedditSource(),
    RedlibSource.name: RedlibSource(),
    MastodonSource.name: MastodonSource(),
    GDELTSource.name: GDELTSource(),
    NitterSource.name: NitterSource(),
    ArxivSource.name: ArxivSource(),
    OpenAlexSource.name: OpenAlexSource(),
    CrossrefSource.name: CrossrefSource(),
    BiorxivSource.name: BiorxivSource(),
    RssSource.name: RssSource(),
}

SOURCE_REGISTRY: dict[str, Source] = _INSTANCES

SOURCE_META = [
    {"name": s.name, "default_interval_s": s.default_interval_s}
    for s in _INSTANCES.values()
]

__all__ = [
    "SOURCE_REGISTRY",
    "SOURCE_META",
    "Source",
    "Observation",
    "obs_id",
    "now_ms",
]
