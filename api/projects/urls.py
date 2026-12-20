from django.urls import path

from projects.views import (
    AssetView,
    MyProjectDetailView,
    MyProjectListCreateView,
    MyProjectPublishView,
    MyProjectUnpublishView,
    ProjectDetailView,
    ProjectListView,
    TagListView,
)

urlpatterns = [
    path("projects/", ProjectListView.as_view(), name="project-list"),
    path("projects/<str:slug>/", ProjectDetailView.as_view(), name="project-detail"),
    path("tags/", TagListView.as_view(), name="tag-list"),
    path("assets/<uuid:asset_id>/", AssetView.as_view(), name="asset"),
    path("me/projects/", MyProjectListCreateView.as_view(), name="my-project-list"),
    path(
        "me/projects/<uuid:project_id>/",
        MyProjectDetailView.as_view(),
        name="my-project-detail",
    ),
    path(
        "me/projects/<uuid:project_id>/publish/",
        MyProjectPublishView.as_view(),
        name="my-project-publish",
    ),
    path(
        "me/projects/<uuid:project_id>/unpublish/",
        MyProjectUnpublishView.as_view(),
        name="my-project-unpublish",
    ),
]
