from __future__ import annotations

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import override_settings

from projects.models import Project

pytestmark = pytest.mark.django_db


@override_settings(DEBUG=True, DEMO_ENABLED=True)
def test_seed_demo_is_idempotent_and_heat_is_latest():
    call_command("seed_demo", verbosity=0)
    assert Project.objects.count() == 6
    assert all(project.editions.filter(slot="live").exists() for project in Project.objects.all())
    first_id = Project.objects.order_by("-first_published_at", "-id").first().id
    heat = Project.objects.get(owner__username="demo_ada")
    assert heat.id == first_id
    assert heat.editions.get(slot="live").title == "Why does a heated rod cool down?"
    call_command("seed_demo", verbosity=0)
    assert Project.objects.count() == 6


@override_settings(DEBUG=False, DEMO_ENABLED=True)
def test_seed_refuses_production():
    with pytest.raises(CommandError):
        call_command("seed_demo", verbosity=0)
