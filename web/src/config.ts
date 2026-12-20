const contactEmail =
  (import.meta.env.VITE_CONTACT_EMAIL as string | undefined)?.trim() || "matrix@example.org";

export const siteConfig = {
  name: "Matrix",
  subtitle: "Scientific Computing",
  description:
    "A public library of scientific computing projects. Each project answers one question twice: a clear explanation and the author's original technical document.",
  contactEmail,
  about: {
    intro:
      "Matrix is a public archive of scientific computing projects. Each entry pairs two author-supplied documents about one question: an accessible explanation for a curious reader and the author's original derivation, references and code.",
    views:
      "Open any project and switch between Explanation and Original at the same address. The switch is part of the URL, so a copied link opens the exact view someone shared. Explanation is the default; the second tab is always called Original. Nothing is generated for you, and no view claims that authorship has been verified by a machine.",
    formats:
      "A project is a flat bundle: two Markdown documents, a cover image (PNG, JPEG or WebP), a banner image, and from zero to twelve figure images referenced from the Markdown. Documents are strict UTF-8 and at most 256 KiB each; images are at most 4 MiB each. Covers are center-cropped to 1200×750 and banners to 1800×600. Figures keep their aspect ratio, are limited to 2400 pixels on the longest edge and are re-encoded as static WebP. SVG, GIF, PDF, archives and raw HTML are not accepted. There are no downloadable attachments beyond the documents and validated figures shown in the reader.",
    attribution:
      "Authors supply every text and image. The handle on a project is the account that published it. If a project includes an optional GitHub link, it is shown as a reference and is never fetched or ingested. The archive does not infer authorship, generate explanations or run submitted code.",
    responsibility:
      "The author is responsible for having the rights to every file they upload and for the accuracy of the explanation, the original document and the code samples. Publishing a new draft replaces the previous published text and figures together. Removing a project is permanent and removes its images as well; readers who already downloaded a copy may still have it.",
    removal:
      "To request removal of content or report a rights, accuracy or privacy concern, contact the archive using the address on this page. Include the project URL and a clear description of the issue. An administrator can remove a project, including a draft, after reviewing the request.",
    passwords:
      "There is no public password reset by email, because the archive does not require or verify an email address. A signed-in reader can change their password with their current password, which also signs out other sessions. If you lose access, an operator can only recover the account after verifying your identity manually with manage.py changepassword. Without that proof, recovery is unavailable.",
  },
} as const;

