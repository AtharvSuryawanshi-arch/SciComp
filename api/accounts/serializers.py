import re

from rest_framework import serializers

from accounts.models import USERNAME_REGEX
from accounts.services import validate_new_password
from common.serializers import StrictSerializer


class SessionUserSerializer(serializers.Serializer):
    id = serializers.CharField()
    username = serializers.CharField()
    role = serializers.ChoiceField(choices=["member", "admin"])


class SessionPayloadSerializer(serializers.Serializer):
    user = SessionUserSerializer(allow_null=True)
    csrfToken = serializers.CharField()


class RegisterSerializer(StrictSerializer):
    username = serializers.CharField(max_length=30)
    password = serializers.CharField(min_length=12, max_length=128, write_only=True, trim_whitespace=False)
    passwordConfirm = serializers.CharField(
        min_length=12, max_length=128, write_only=True, trim_whitespace=False
    )

    def validate_username(self, value):
        value = value.strip()
        if not re.fullmatch(USERNAME_REGEX, value):
            raise serializers.ValidationError("Use 3–30 lowercase letters, digits or underscores.")
        return value

    def validate(self, attrs):
        if attrs["password"] != attrs["passwordConfirm"]:
            raise serializers.ValidationError({"passwordConfirm": ["Passwords do not match."]})
        validate_new_password(attrs["password"], attrs["username"])
        return attrs


class LoginSerializer(StrictSerializer):
    username = serializers.CharField(max_length=30)
    password = serializers.CharField(max_length=128, write_only=True, trim_whitespace=False)

    def validate_username(self, value):
        return value.strip()


class PasswordChangeSerializer(StrictSerializer):
    currentPassword = serializers.CharField(max_length=128, write_only=True, trim_whitespace=False)
    newPassword = serializers.CharField(min_length=12, max_length=128, write_only=True, trim_whitespace=False)
    newPasswordConfirm = serializers.CharField(
        min_length=12, max_length=128, write_only=True, trim_whitespace=False
    )

    def validate(self, attrs):
        if attrs["newPassword"] != attrs["newPasswordConfirm"]:
            raise serializers.ValidationError({"newPasswordConfirm": ["Passwords do not match."]})
        validate_new_password(attrs["newPassword"], self.context["request"].user.username)
        return attrs
