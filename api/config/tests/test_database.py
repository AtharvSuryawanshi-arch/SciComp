from __future__ import annotations

import pytest
from django.core.exceptions import ImproperlyConfigured

from config.database import build_database_config


def test_postgres_environment_is_the_local_default():
    config = build_database_config(
        {
            "POSTGRES_DB": "matrix",
            "POSTGRES_USER": "matrix",
            "POSTGRES_PASSWORD": "secret",
            "POSTGRES_HOST": "db",
            "POSTGRES_PORT": "5432",
        }
    )
    assert config["NAME"] == "matrix"
    assert config["HOST"] == "db"
    assert config["PORT"] == "5432"
    assert "OPTIONS" not in config


def test_database_url_supports_tls_and_encoded_credentials():
    config = build_database_config(
        {
            "DATABASE_URL": (
                "postgresql://user:p%40ss@example.neon.tech:5433/neondb"
                "?sslmode=require&channel_binding=require&connect_timeout=7&ignored=true"
            )
        }
    )
    assert config["NAME"] == "neondb"
    assert config["USER"] == "user"
    assert config["PASSWORD"] == "p@ss"
    assert config["HOST"] == "example.neon.tech"
    assert config["PORT"] == "5433"
    assert config["OPTIONS"] == {
        "sslmode": "require",
        "channel_binding": "require",
        "connect_timeout": 7,
    }


def test_postgres_sslmode_environment_is_supported():
    config = build_database_config(
        {
            "POSTGRES_PASSWORD": "secret",
            "POSTGRES_SSLMODE": "require",
            "POSTGRES_CHANNEL_BINDING": "require",
        }
    )
    assert config["OPTIONS"] == {
        "sslmode": "require",
        "channel_binding": "require",
    }


@pytest.mark.parametrize(
    "url",
    ["mysql://user:pass@host/db", "postgresql:///db", "postgresql://host"],
)
def test_invalid_database_urls_fail_clearly(url):
    with pytest.raises(ImproperlyConfigured):
        build_database_config({"DATABASE_URL": url})
