import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ProjectCard } from "./ProjectCard";
import type { PublicCard } from "../api/types";

const project: PublicCard = {
  slug: "why-does-a-heated-rod-cool-down-abc",
  title: "Why does a heated rod cool down?",
  summary: "Follow a cooling rod from a familiar observation to an exact solution.",
  tags: ["pde", "python", "heat-transfer", "extra"],
  author: "demo_ada",
  firstPublishedAt: "2026-03-14T10:00:00Z",
  lastPublishedAt: null,
  githubUrl: "https://github.com/Owner/Repo",
  cover: {
    id: "asset-1",
    name: "cover",
    url: "/api/v1/assets/asset-1/",
    width: 1200,
    height: 750,
    alt: "Temperature profiles flattening over time",
    byteSize: 1000,
  },
};

describe("ProjectCard", () => {
  it("links the card body, shows up to three tags and keeps GitHub outside the body link", () => {
    render(
      <MemoryRouter>
        <ProjectCard project={project} />
      </MemoryRouter>,
    );
    const titleLink = screen.getByRole("link", {
      name: /Why does a heated rod cool down\?/,
    });
    expect(titleLink.getAttribute("href")).toBe(`/p/${project.slug}`);
    expect(screen.getByText("14 Mar 2026")).toBeInTheDocument();
    expect(screen.getByText("demo_ada")).toBeInTheDocument();
    expect(screen.getByText("pde")).toBeInTheDocument();
    expect(screen.getByText("heat-transfer")).toBeInTheDocument();
    expect(screen.queryByText("extra")).not.toBeInTheDocument();
    const github = screen.getByRole("link", { name: /GitHub repository/ });
    expect(github.getAttribute("href")).toBe(project.githubUrl);
    expect(github.getAttribute("rel")).toBe("noopener noreferrer");
    expect(titleLink.contains(github)).toBe(false);
    const image = screen.getByRole("img", { name: project.cover.alt });
    expect(image.getAttribute("width")).toBe("1200");
    expect(image.getAttribute("height")).toBe("750");
  });
});

