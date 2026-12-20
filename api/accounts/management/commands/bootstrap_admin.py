from __future__ import annotations

import getpass
import re

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import IntegrityError, transaction

from accounts.models import USERNAME_REGEX, User


class Command(BaseCommand):
    help = (
        "Interactively provision the single application administrator. "
        "Prompts for a username and a hidden password. Refuses to create a second admin."
    )

    def handle(self, *args, **options):
        if User.objects.filter(role=User.ROLE_ADMIN).exists():
            raise CommandError("An administrator already exists. Refusing to create a second one.")

        username = ""
        while not re.fullmatch(USERNAME_REGEX, username):
            username = input("Admin username (3-30 lowercase letters, digits, _): ").strip()
            if not re.fullmatch(USERNAME_REGEX, username):
                self.stderr.write("Invalid username. Try again.")

        password = ""
        for _attempt in range(3):
            password = getpass.getpass("Admin password (hidden, 12-128 characters): ")
            confirm = getpass.getpass("Confirm password: ")
            if password != confirm:
                self.stderr.write("Passwords do not match.")
                continue
            if not 12 <= len(password) <= 128:
                self.stderr.write("Password must be 12-128 characters.")
                continue
            try:
                validate_password(password, user=User(username=username))
            except ValidationError as exc:
                for message in exc.messages:
                    self.stderr.write(f"  {message}")
                continue
            break
        else:
            raise CommandError("Could not set a valid password after three attempts.")

        try:
            with transaction.atomic():
                if User.objects.filter(role=User.ROLE_ADMIN).exists():
                    raise CommandError("An administrator already exists. Refusing to create a second one.")
                User.objects.create_user(username=username, password=password, role=User.ROLE_ADMIN)
        except IntegrityError as exc:
            raise CommandError("An administrator already exists. Refusing to create a second one.") from exc

        self.stdout.write(
            self.style.SUCCESS(
                f"Administrator '{username}' created. This role has no Django superuser powers. "
                "Store the password safely; there is no public password reset."
            )
        )
