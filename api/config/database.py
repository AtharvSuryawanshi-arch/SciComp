from __future__ import annotations

import os
from collections.abc import Mapping
from urllib.parse import parse_qsl, unquote, urlsplit

from django.core.exceptions import ImproperlyConfigured

ALLOWED_URL_OPTIONS = {
    "sslmode",
    "channel_binding",
    "connect_timeout",
    "application_name",
    "target_session_attrs",
}


def build_database_config(environ: Mapping[str, str] | None = None) -> dict:
    """Build Django's PostgreSQL config from POSTGRES_* or DATABASE_URL.

    DATABASE_URL is preferred when present so hosted platforms can provide the
    full connection string (including sslmode/channel_binding) without copying
    individual fields. Compose/local development keeps using POSTGRES_*.
    """

    env = os.environ if environ is None else environ
    conn_max_age = int(env.get("POSTGRES_CONN_MAX_AGE", "60"))
    url = (env.get("DATABASE_URL") or "").strip()

    if url:
        parsed = urlsplit(url)
        if parsed.scheme not in {"postgres", "postgresql", "postgresql+psycopg"}:
            raise ImproperlyConfigured("DATABASE_URL must use a postgres:// or postgresql:// scheme.")
        if not parsed.hostname:
            raise ImproperlyConfigured("DATABASE_URL must include a database host.")
        database_name = unquote(parsed.path.lstrip("/"))
        if not database_name:
            raise ImproperlyConfigured("DATABASE_URL must include a database name.")
        options: dict = {}
        for key, value in parse_qsl(parsed.query, keep_blank_values=False):
            if key not in ALLOWED_URL_OPTIONS:
                continue
            if key == "connect_timeout" and value.isdigit():
                options[key] = int(value)
            else:
                options[key] = value
        config = {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": database_name,
            "USER": unquote(parsed.username or ""),
            "PASSWORD": unquote(parsed.password or ""),
            "HOST": parsed.hostname,
            "PORT": str(parsed.port or 5432),
            "CONN_MAX_AGE": conn_max_age,
        }
    else:
        options = {}
        for env_key, option_key in (
            ("POSTGRES_SSLMODE", "sslmode"),
            ("POSTGRES_CHANNEL_BINDING", "channel_binding"),
        ):
            value = (env.get(env_key) or "").strip()
            if value:
                options[option_key] = value
        config = {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": env.get("POSTGRES_DB", "matrix"),
            "USER": env.get("POSTGRES_USER", "matrix"),
            "PASSWORD": env.get("POSTGRES_PASSWORD", ""),
            "HOST": env.get("POSTGRES_HOST", "db"),
            "PORT": env.get("POSTGRES_PORT", "5432"),
            "CONN_MAX_AGE": conn_max_age,
        }

    if options:
        config["OPTIONS"] = options
    return config
