from rest_framework.authentication import SessionAuthentication as DrfSessionAuthentication
from rest_framework.exceptions import AuthenticationFailed


class SessionAuthentication(DrfSessionAuthentication):
    """Django session authentication with a real 401 challenge."""

    def authenticate_header(self, request):
        return "Session"

    def authenticate(self, request):
        user = getattr(request._request, "user", None)
        if user is None or not user.is_authenticated:
            return None
        if not user.is_active:
            raise AuthenticationFailed("User inactive or deleted.")
        return (user, None)
