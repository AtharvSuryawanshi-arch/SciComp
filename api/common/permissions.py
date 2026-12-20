from rest_framework.permissions import BasePermission


class IsAdminRole(BasePermission):
    message = "Administrator role required."

    def has_permission(self, request, view):
        user = request.user
        return bool(
            user and user.is_authenticated and user.is_active and getattr(user, "role", None) == "admin"
        )
