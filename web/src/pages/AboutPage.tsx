import { siteConfig } from "../config";
import { useDocumentTitle } from "../hooks/useDocument";
import styles from "./AboutPage.module.css";

export function AboutPage() {
  useDocumentTitle(`About · ${siteConfig.name}`);
  return (
    <div className={styles.page}>
      <h1 className={styles.title}>About the archive</h1>
      <p className={styles.lede}>{siteConfig.about.intro}</p>

      <section className={styles.section} aria-labelledby="about-views">
        <h2 id="about-views">Two views, one question</h2>
        <p>{siteConfig.about.views}</p>
      </section>

      <section className={styles.section} aria-labelledby="about-formats">
        <h2 id="about-formats">What a project contains</h2>
        <p>{siteConfig.about.formats}</p>
        <dl className={styles.meta}>
          <dt>Documents</dt>
          <dd>Two Markdown files, strict UTF-8, up to 256 KiB each</dd>
          <dt>Cover</dt>
          <dd>PNG, JPEG or WebP; center crop to 1200×750; at least 600×375</dd>
          <dt>Banner</dt>
          <dd>PNG, JPEG or WebP; center crop to 1800×600; at least 900×300</dd>
          <dt>Figures</dt>
          <dd>0–12 images; longest edge at most 2400px; 4 MiB each input</dd>
          <dt>Figures in text</dt>
          <dd>Inline <code>![alt text](profiles.png)</code> references only</dd>
        </dl>
      </section>

      <section className={styles.section} aria-labelledby="about-attribution">
        <h2 id="about-attribution">Attribution and GitHub links</h2>
        <p>{siteConfig.about.attribution}</p>
      </section>

      <section className={styles.section} aria-labelledby="about-responsibility">
        <h2 id="about-responsibility">Rights and accuracy</h2>
        <p>{siteConfig.about.responsibility}</p>
      </section>

      <section className={styles.section} aria-labelledby="about-removal">
        <h2 id="about-removal">Removal requests</h2>
        <p>
          {siteConfig.about.removal}{" "}
          <a className={styles.contact} href={`mailto:${siteConfig.contactEmail}`}>
            {siteConfig.contactEmail}
          </a>
        </p>
      </section>

      <section className={styles.section} aria-labelledby="about-passwords">
        <h2 id="about-passwords">Accounts and passwords</h2>
        <p>{siteConfig.about.passwords}</p>
      </section>
    </div>
  );
}

