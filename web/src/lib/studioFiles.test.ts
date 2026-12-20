import { describe, expect, it } from "vitest";
import {
  analyzeIncomingFile,
  canonicalPrimaryFilename,
  figureNameProblem,
} from "./studioFiles";

function file(name: string, type = "application/octet-stream"): File {
  return new File(["x"], name, { type });
}

describe("incoming file classification", () => {
  it("assigns canonical back and markdown names", () => {
    expect(analyzeIncomingFile(file("back1.png", "image/png")).role).toBe("cover");
    expect(analyzeIncomingFile(file("back2.jpg", "image/jpeg")).role).toBe("banner");
    expect(analyzeIncomingFile(file("mkd1.md", "text/markdown")).role).toBe("explanation");
    expect(analyzeIncomingFile(file("md2.md", "text/markdown")).role).toBe("original");
    expect(analyzeIncomingFile(file("profiles.png", "image/png")).role).toBe("figure");
  });

  it("rejects folders, paths, hidden files, encoded paths and archives", () => {
    expect(analyzeIncomingFile(file("folder/")).assignable).toBe(false);
    expect(analyzeIncomingFile(file(".hidden.png")).assignable).toBe(false);
    expect(analyzeIncomingFile(file("a%2Fb.png")).assignable).toBe(false);
    expect(analyzeIncomingFile(file("plot.svg", "image/svg+xml")).assignable).toBe(false);
    const folder = file("photos.png");
    Object.defineProperty(folder, "webkitRelativePath", { value: "folder/photos.png" });
    expect(analyzeIncomingFile(folder).assignable).toBe(false);
  });

  it("flags ambiguous markdown and invalid figure names for manual assignment", () => {
    const unknownMd = analyzeIncomingFile(file("notes.md", "text/markdown"));
    expect(unknownMd.role).toBeNull();
    expect(unknownMd.assignable).toBe(true);
    const uppercaseFigure = analyzeIncomingFile(file("Plot.PNG", "image/png"));
    expect(uppercaseFigure.role).toBeNull();
    expect(uppercaseFigure.assignable).toBe(true);
  });

  it("validates figure names and reserves back1/back2", () => {
    expect(figureNameProblem("profiles.png")).toBeNull();
    expect(figureNameProblem("Plot.png")).not.toBeNull();
    expect(figureNameProblem("a.b.png")).not.toBeNull();
    expect(figureNameProblem("back1.png")).not.toBeNull();
    expect(figureNameProblem("a")).not.toBeNull();
    expect(canonicalPrimaryFilename("cover", "back1.jpeg")).toBe("cover.jpeg");
  });
});
