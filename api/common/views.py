from django.db import connection
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

HealthSerializer = inline_serializer(
    name="Health",
    fields={"status": serializers.CharField()},
)


class HealthView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    @extend_schema(responses={200: HealthSerializer, 503: HealthSerializer}, auth=[])
    def get(self, request):
        return self.check()

    def check(self):
        return Response({"status": "ok"})


class LiveHealthView(HealthView):
    pass


class ReadyHealthView(HealthView):
    def check(self):
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1")
                cursor.fetchone()
        except Exception:
            return Response({"status": "unavailable"}, status=503)
        return Response({"status": "ok"})


live_health = LiveHealthView.as_view()
ready_health = ReadyHealthView.as_view()
