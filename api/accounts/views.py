from drf_spectacular.utils import OpenApiResponse
from rest_framework import parsers, permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts import services
from accounts.serializers import (
    LoginSerializer,
    PasswordChangeSerializer,
    RegisterSerializer,
    SessionPayloadSerializer,
)
from common.schema import documented


class SessionView(APIView):
    permission_classes = [permissions.AllowAny]

    @documented(responses={200: SessionPayloadSerializer}, summary="Ensure CSRF cookie and session")
    def get(self, request):
        return Response(services.session_payload(request))


class RegisterView(APIView):
    permission_classes = [permissions.AllowAny]
    parser_classes = [parsers.JSONParser]

    @documented(
        request=RegisterSerializer,
        responses={201: SessionPayloadSerializer},
        summary="Register a member and sign in",
    )
    def post(self, request):
        services.consume_registration_allowance(request)
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        old_key = request.session.session_key
        user = services.register_user(
            username=serializer.validated_data["username"],
            password=serializer.validated_data["password"],
        )
        services.login_user(request, user, old_session_key=old_key)
        return Response(services.session_payload(request), status=201)


class LoginView(APIView):
    permission_classes = [permissions.AllowAny]
    parser_classes = [parsers.JSONParser]

    @documented(
        request=LoginSerializer,
        responses={200: SessionPayloadSerializer},
        summary="Sign in with a handle and password",
    )
    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = services.authenticate_user(
            serializer.validated_data["username"], serializer.validated_data["password"]
        )
        old_key = request.session.session_key
        services.login_user(request, user, old_session_key=old_key)
        return Response(services.session_payload(request))


class LogoutView(APIView):
    permission_classes = [permissions.AllowAny]
    parser_classes = []

    @documented(
        request=None,
        responses={204: OpenApiResponse(description="Session flushed.")},
        summary="Sign out and flush the session",
    )
    def post(self, request):
        services.logout_user(request)
        return Response(status=status.HTTP_204_NO_CONTENT)


class PasswordChangeView(APIView):
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [parsers.JSONParser]

    @documented(
        request=PasswordChangeSerializer,
        responses={200: SessionPayloadSerializer},
        summary="Change password and invalidate other sessions",
    )
    def post(self, request):
        serializer = PasswordChangeSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        services.change_password(
            request,
            request.user,
            serializer.validated_data["currentPassword"],
            serializer.validated_data["newPassword"],
        )
        return Response(services.session_payload(request))
