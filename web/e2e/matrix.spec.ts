import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import path from "node:path";

const FIXTURE_DIR =
  process.env.E2E_FIXTURE_DIR ??
  path.resolve(process.cwd(), "..", "api", "fixtures", "heat_equation");
const ADMIN_USERNAME = "e2e_admin";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "E2E-Admin-Password-12345!";

const suffix = Date.now().toString(36).slice(-7);
const authorUsername = `e2e_${suffix}`;
let authorPassword = "CobaltRiver54!";
const uploadedTitle = `E2E heated rod ${suffix}`;
let uploadedSlug = "";

test.describe.configure({ mode: "serial" });

async function loginAs(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Handle").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

async function newGuestContext(browser: Browser, baseURL: string | undefined): Promise<BrowserContext> {
  return browser.newContext({
    baseURL,
    viewport: { width: 1440, height: 900 },
  });
}

test.describe("authoring and moderation flow", () => {
  test("registers, signs out, signs in, changes password and invalidates another session", async ({
    page,
    browser,
  }) => {
    await page.goto(`/register?next=${encodeURIComponent("/account")}`);
    await page.getByLabel("Handle").fill(authorUsername);
    await page.getByLabel("Password", { exact: true }).fill(authorPassword);
    await page.getByLabel("Confirm password").fill(authorPassword);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/account$/);
    await expect(page.getByText(authorUsername)).toBeVisible();

    const otherContext = await browser.newContext({
      baseURL: test.info().project.use.baseURL,
      viewport: { width: 1200, height: 900 },
    });
    const otherPage = await otherContext.newPage();
    await loginAs(otherPage, authorUsername, authorPassword);
    await expect(otherPage.getByRole("button", { name: "Logout" })).toBeVisible();

    await page.getByLabel("Current password").fill(authorPassword);
    await page.getByLabel("New password", { exact: true }).fill("CopperMeadow88!");
    await page.getByLabel("Confirm new password").fill("CopperMeadow88!");
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText(/Password changed/)).toBeVisible();
    authorPassword = "CopperMeadow88!";

    // The other session was revoked by the password change.
    await otherPage.goto("/studio");
    await expect(otherPage).toHaveURL(/\/login\?next=%2Fstudio/);
    await otherContext.close();

    await page.locator("main").getByRole("button", { name: "Logout" }).click();
    await expect(page).toHaveURL(/\/$/);
    await page.goto("/studio");
    await expect(page).toHaveURL(/\/login\?next=%2Fstudio/);
    await page.getByLabel("Handle").fill(authorUsername);
    await page.getByLabel("Password", { exact: true }).fill(authorPassword);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/studio$/);
    await expect(page.getByRole("heading", { name: "Your projects" })).toBeVisible();
  });

  test("uploads the sample bundle, previews privately, saves, publishes and reads as a guest", async ({
    page,
  }) => {
    await loginAs(page, authorUsername, authorPassword);
    await page.goto("/studio/new");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex, nofollow",
    );
    await page.getByLabel("Title").fill(uploadedTitle);
    await page
      .getByLabel("Summary")
      .fill(
        "An end-to-end bundle with a cooling rod, a clear explanation and an original derivation.",
      );
    await page.getByLabel("Tags").fill("pde, e2e, python");
    await page.getByLabel("Cover alt text").fill("Temperature profiles shrinking over time");
    await page.getByLabel("Banner alt text").fill("Decaying curves on a fixed interval");
    await page.getByRole("button", { name: "Next →" }).click();

    await page.locator("#bulk-files-input").setInputFiles([
      path.join(FIXTURE_DIR, "back1.png"),
      path.join(FIXTURE_DIR, "back2.png"),
      path.join(FIXTURE_DIR, "mkd1.md"),
      path.join(FIXTURE_DIR, "mkd2.md"),
      path.join(FIXTURE_DIR, "profiles.png"),
    ]);
    await expect(page.getByAltText("Cover preview")).toBeVisible();
    await expect(page.getByAltText("Banner preview")).toBeVisible();
    await expect(page.getByText("profiles.png", { exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Explanation Markdown" })).toHaveValue(
      /Why does the middle cool down/,
    );
    await expect(page.getByRole("textbox", { name: "Original Markdown" })).toHaveValue(
      /## Model/,
    );

    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(page.getByText(/Private preview/)).toBeVisible();
    await expect(page.getByRole("heading", { name: uploadedTitle, level: 1 })).toBeVisible();
    await expect(page.locator(".katex").first()).toBeVisible();
    await expect(page.locator('img[alt="Four temperature profiles with a falling peak"]')).toBeVisible();

    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page).toHaveURL(/\/studio\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("button", { name: "Publish" })).toBeEnabled();
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText(/Project published/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Publish" })).toBeDisabled();

    await page.locator("aside").getByRole("button", { name: "Logout" }).click();
    await expect(page).toHaveURL(/\/$/);

    await page.getByLabel("Search").fill(uploadedTitle);
    const card = page.getByRole("link", { name: new RegExp(uploadedTitle) });
    await expect(card).toBeVisible();
    await card.click();
    await expect(page).toHaveURL(/\/p\/[a-z0-9-]+$/);
    uploadedSlug = new URL(page.url()).pathname.split("/").pop() ?? "";
    await expect(page.getByRole("heading", { name: uploadedTitle, level: 1 })).toBeVisible();
    await expect(page.getByText("AI-assisted explanation")).toHaveCount(0);
    await expect(page.locator('img[alt="Four temperature profiles with a falling peak"]')).toBeVisible();
    await page.getByRole("button", { name: "Original" }).click();
    await expect(page).toHaveURL(/\?view=original$/);
    await expect(page.getByText("Python", { exact: true })).toBeVisible();
    await expect(page.getByText("C++", { exact: true })).toBeVisible();
    await expect(page.locator('img[alt="Exact solutions at four times"]')).toBeVisible();
  });

  test("edits the original while retaining every image and checks guest visibility", async ({
    page,
    browser,
  }) => {
    await loginAs(page, authorUsername, authorPassword);
    await page.goto("/studio");
    const row = page.locator("li", { hasText: uploadedTitle });
    await expect(row).toBeVisible();
    await row.getByRole("link", { name: "Edit" }).click();
    await expect(page).toHaveURL(/\/studio\/[0-9a-f-]{36}$/);
    await page.getByRole("button", { name: "Files", exact: true }).click();
    await expect(page.getByAltText("Cover preview")).toBeVisible();
    const explanation = page.getByRole("textbox", { name: "Explanation Markdown" });
    const original = page.getByRole("textbox", { name: "Original Markdown" });
    await expect(explanation).toHaveValue(/Why does the middle cool down/);
    await expect(original).toHaveValue(/## Model/);
    const addition = "\n\nGuest visibility check paragraph.\n";
    await original.fill((await original.inputValue()) + addition);
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Publish" })).toBeEnabled();

    const guestContext = await newGuestContext(browser, test.info().project.use.baseURL);
    const guestPage = await guestContext.newPage();
    await guestPage.goto(`/p/${uploadedSlug}?view=original`);
    await expect(guestPage.getByRole("heading", { name: uploadedTitle, level: 1 })).toBeVisible();
    await expect(guestPage.getByText("Guest visibility check paragraph.")).toHaveCount(0);
    await expect(guestPage.locator('img[alt="Exact solutions at four times"]')).toBeVisible();

    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText(/Project published/)).toBeVisible();
    await guestPage.reload();
    await expect(guestPage.getByText("Guest visibility check paragraph.")).toBeVisible();
    await expect(guestPage.locator('img[alt="Exact solutions at four times"]')).toBeVisible();
    await guestContext.close();
  });

  test("preserves local edits on a stale save and reloads the saved version on request", async ({
    browser,
  }) => {
    const baseURL = test.info().project.use.baseURL;
    const contextA = await browser.newContext({ baseURL, viewport: { width: 1300, height: 900 } });
    const contextB = await browser.newContext({ baseURL, viewport: { width: 1300, height: 900 } });
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    await loginAs(pageA, authorUsername, authorPassword);
    await loginAs(pageB, authorUsername, authorPassword);
    // Determine the project id from the studio list.
    await pageA.goto("/studio");
    const editHref = await pageA
      .locator("li", { hasText: uploadedTitle })
      .getByRole("link", { name: "Edit" })
      .getAttribute("href");
    expect(editHref).toContain("/studio/");
    await pageA.goto(editHref!);
    await pageB.goto(editHref!);
    await pageA.getByRole("button", { name: "Files", exact: true }).click();
    await pageB.getByRole("button", { name: "Files", exact: true }).click();
    const originalA = pageA.getByRole("textbox", { name: "Original Markdown" });
    const originalB = pageB.getByRole("textbox", { name: "Original Markdown" });
    await originalA.fill((await originalA.inputValue()) + "\n\nEdit from page A.\n");
    await pageA.getByRole("button", { name: "Save draft" }).click();
    await expect(pageA.getByText("Draft saved.")).toBeVisible();
    await originalB.fill((await originalB.inputValue()) + "\n\nEdit from page B.\n");
    await pageB.getByRole("button", { name: "Save draft" }).click();
    await expect(
      pageB.getByText(/This project changed elsewhere\. Reload saved version\./),
    ).toBeVisible();
    await expect(originalB).toHaveValue(/Edit from page B/);
    await pageB.getByRole("button", { name: /Reload saved version/ }).click();
    await expect(pageB.getByText("Loaded the latest saved version.")).toBeVisible();
    await expect(originalB).toHaveValue(/Edit from page A/);
    await expect(originalB).not.toHaveValue(/Edit from page B/);
    await contextA.close();
    await contextB.close();
  });

  test("moderates users and projects with exact confirmations and an audit trail", async ({
    page,
    browser,
  }) => {
    await loginAs(page, ADMIN_USERNAME, ADMIN_PASSWORD);
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Moderation" })).toBeVisible();
    await page.getByLabel("Search users").fill(ADMIN_USERNAME);
    await expect(page.getByRole("cell", { name: ADMIN_USERNAME })).toBeVisible();
    await expect(page.getByRole("button", { name: /Remove \(self disabled\)/ })).toBeDisabled();

    await page.getByRole("button", { name: "Projects", exact: true }).click();
    await page.getByLabel("Search projects").fill(uploadedTitle);
    const projectRow = page.locator("tr", { hasText: uploadedTitle });
    await expect(projectRow).toBeVisible();
    await projectRow.getByRole("button", { name: "Remove" }).click();
    await expect(page.getByRole("heading", { name: "Remove this project?" })).toBeVisible();
    const removalReason = `Removing ${uploadedTitle} after e2e validation.`;
    await page.getByLabel("Type the slug to confirm").fill(uploadedSlug);
    await page.getByLabel("Reason (10–500 characters)").fill(removalReason);
    await page.getByRole("dialog").getByRole("button", { name: "Remove project" }).click();
    await expect(page.getByText("Project permanently removed.")).toBeVisible();

    const guestContext = await newGuestContext(browser, test.info().project.use.baseURL);
    const guestPage = await guestContext.newPage();
    await guestPage.goto(`/p/${uploadedSlug}`);
    await expect(guestPage.getByRole("heading", { name: "Project not found" })).toBeVisible();
    await guestContext.close();

    await page.getByRole("button", { name: "Activity", exact: true }).click();
    await page.getByLabel("Search activity").fill("admin.project.remove");
    const activityRow = page.locator("tr", { hasText: removalReason });
    await expect(activityRow).toBeVisible();
    await expect(
      activityRow.getByRole("cell", { name: "admin.project.remove" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Users", exact: true }).click();
    await page.getByLabel("Search users").fill(authorUsername);
    const userRow = page.locator("tr", { hasText: authorUsername });
    await expect(userRow).toBeVisible();
    await userRow.getByRole("button", { name: "Remove account" }).click();
    await expect(page.getByRole("heading", { name: "Remove this account?" })).toBeVisible();
    await page.getByLabel("Type the handle to confirm").fill(authorUsername);
    await page.getByLabel("Reason (10–500 characters)").fill("Removing an end-to-end test account.");
    await page.getByRole("dialog").getByRole("button", { name: "Remove account" }).click();
    await expect(page.getByText("Account removed and handle reserved.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Moderation" })).toBeVisible();
  });
});

test.describe("public reader and accessibility", () => {
  test("reads both views, shares links, restores history, copies code and has no console errors", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("pageerror", (error) => errors.push(`PAGEERROR ${error.message}`));

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Recent projects" })).toBeVisible();
    await page.getByLabel("Search").fill("heated");
    await expect(page).toHaveURL(/q=heated/);
    const heatCard = page.getByRole("link", { name: /Why does a heated rod cool down\?/ }).first();
    await expect(heatCard).toBeVisible();
    await heatCard.click();
    await expect(page).toHaveURL(/\/p\/[a-z0-9-]+$/);
    const slug = new URL(page.url()).pathname.split("/").pop() ?? "";
    await expect(page.getByRole("heading", { name: "Why does a heated rod cool down?", level: 1 })).toBeVisible();
    await expect(page).toHaveTitle(/Explanation/);
    await expect(page.locator(".katex").first()).toBeVisible();
    await expect(page.getByText("AI-assisted explanation")).toBeVisible();
    const aside = page.getByRole("complementary", { name: "Contents" });
    await expect(aside).toBeVisible();
    await aside.getByRole("link", { name: "A prediction you can check" }).click();
    await expect(page).toHaveURL(/#explanation-a-prediction-you-can-check$/);
    await expect(page.locator("#explanation-a-prediction-you-can-check")).toBeVisible();
    await expect(page.locator('img[alt="Four temperature profiles with a falling peak"]')).toBeVisible();

    await page.getByRole("button", { name: "Original" }).click();
    await expect(page).toHaveURL(/\?view=original$/);
    await expect(page).toHaveTitle(/Original/);
    await expect(page.locator(".katex-display").first()).toBeVisible();
    await expect(page.locator('img[alt="Exact solutions at four times"]')).toBeVisible();
    await expect(page.getByText("Python", { exact: true })).toBeVisible();
    await expect(page.getByText("C++", { exact: true })).toBeVisible();
    const copyButton = page.getByRole("button", { name: "Copy code" }).first();
    await copyButton.click();
    await expect(page.getByRole("button", { name: "Copied" }).first()).toBeVisible();

    // History restores the prior view.
    await page.goBack();
    await expect(page).not.toHaveURL(/view=original/);
    await expect(page.getByRole("button", { name: "Explanation" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.goForward();
    await expect(page).toHaveURL(/\?view=original/);

    // Direct heading links work after rendering.
    await page.goto(`/p/${slug}?view=original#original-reproduce-the-peak`);
    await expect(page.locator("#original-reproduce-the-peak")).toBeVisible();
    // Unknown view values normalize to Explanation.
    await page.goto(`/p/${slug}?view=unknown`);
    await expect(page).not.toHaveURL(/view=unknown/);
    await expect(page.getByRole("button", { name: "Explanation" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(errors).toEqual([]);
  });

  test("flags keyboard shortcuts, mobile drawer focus return and accessible landmarks", async ({
    page,
    browser,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Recent projects" })).toBeVisible();
    await page.keyboard.press("/");
    await expect(page.getByLabel("Search")).toBeFocused();

    const mobileContext = await browser.newContext({
      baseURL: test.info().project.use.baseURL,
      viewport: { width: 360, height: 800 },
      colorScheme: "dark",
    });
    const mobile = await mobileContext.newPage();
    await mobile.goto("/");
    const menu = mobile.getByRole("button", { name: "Menu" });
    await menu.click();
    const dialog = mobile.getByRole("dialog", { name: "Navigation" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("link", { name: /About/ })).toBeVisible();
    await mobile.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(menu).toBeFocused();
    await mobileContext.close();
  });

  test("has no page-wide horizontal scroll at 360, 768 and 1440 in light and dark", async ({
    browser,
    request,
  }) => {
    const response = await request.get("/api/v1/projects/?q=heated");
    expect(response.ok()).toBeTruthy();
    const body = (await response.json()) as { results: { slug: string }[] };
    const slug = body.results[0]?.slug;
    expect(slug).toBeTruthy();
    for (const width of [360, 768, 1440]) {
      for (const colorScheme of ["light", "dark"] as const) {
        const context = await browser.newContext({
          baseURL: test.info().project.use.baseURL,
          viewport: { width, height: 900 },
          colorScheme,
        });
        const page = await context.newPage();
        for (const url of ["/", `/p/${slug}`, `/p/${slug}?view=original`]) {
          await page.goto(url);
          await expect(page.locator("main")).toBeVisible();
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          );
          expect(overflow, `${url} at ${width}px ${colorScheme}`).toBeLessThanOrEqual(1);
        }
        await context.close();
      }
    }
  });

  test("passes axe accessibility scans on the feed and reader", async ({ page, request }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Recent projects" })).toBeVisible();
    const feedResults = await new AxeBuilder({ page }).analyze();
    expect(feedResults.violations).toEqual([]);
    const response = await request.get("/api/v1/projects/?q=heated");
    const body = (await response.json()) as { results: { slug: string }[] };
    await page.goto(`/p/${body.results[0].slug}`);
    await expect(page.getByRole("heading", { name: "Why does a heated rod cool down?", level: 1 })).toBeVisible();
    const readerResults = await new AxeBuilder({ page }).analyze();
    expect(readerResults.violations).toEqual([]);
  });
});
