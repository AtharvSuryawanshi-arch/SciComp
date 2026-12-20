from __future__ import annotations

from rest_framework.test import APIClient

DEFAULT_PASSWORD = "CorrectHorseBattery9"


def refresh_csrf(client: APIClient) -> str:
    response = client.get("/api/v1/session/")
    assert response.status_code == 200
    token = response.json()["csrfToken"]
    client.credentials(HTTP_X_CSRFTOKEN=token)
    return token


def register_user(
    client: APIClient,
    username: str,
    password: str = DEFAULT_PASSWORD,
    ip: str = "127.0.0.1",
):
    refresh_csrf(client)
    response = client.post(
        "/api/v1/auth/register/",
        {"username": username, "password": password, "passwordConfirm": password},
        format="json",
        HTTP_X_REAL_IP=ip,
    )
    assert response.status_code == 201, response.content
    client.credentials(HTTP_X_CSRFTOKEN=response.json()["csrfToken"])
    return response


def login_user(
    client: APIClient,
    username: str,
    password: str = DEFAULT_PASSWORD,
    ip: str = "127.0.0.1",
):
    refresh_csrf(client)
    response = client.post(
        "/api/v1/auth/login/",
        {"username": username, "password": password},
        format="json",
        HTTP_X_REAL_IP=ip,
    )
    if response.status_code == 200:
        client.credentials(HTTP_X_CSRFTOKEN=response.json()["csrfToken"])
    return response
