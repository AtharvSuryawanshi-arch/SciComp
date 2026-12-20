from django.apps import AppConfig


class CommonConfig(AppConfig):
    name = "common"

    def ready(self):
        # Imported for drf-spectacular's authentication extension discovery.
        from common import schema  # noqa: F401
