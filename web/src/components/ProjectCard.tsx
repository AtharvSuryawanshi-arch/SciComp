import { Link } from "react-router-dom";
import type { PublicCard } from "../api/types";
import { formatDate } from "../lib/format";
import styles from "./ProjectCard.module.css";

export function ProjectCard({ project }: { project: PublicCard }) {
  return (
    <article className={styles.card}>
      <Link to={`/p/${project.slug}`} className={styles.body}>
        <div className={styles.cover}>
          <img
            src={project.cover.url}
            alt={project.cover.alt}
            width={project.cover.width}
            height={project.cover.height}
            loading="lazy"
            decoding="async"
          />
        </div>
        <div className={styles.text}>
          <h2 className={styles.title}>{project.title}</h2>
          <p className={styles.summary}>{project.summary}</p>
        </div>
      </Link>
      <div className={styles.meta}>
        <span className={styles.author}>{project.author}</span>
        <span aria-hidden="true">·</span>
        <time dateTime={project.firstPublishedAt}>{formatDate(project.firstPublishedAt)}</time>
      </div>
      <div className={styles.tags} aria-label="Tags">
        {project.tags.slice(0, 3).map((tag) => (
          <span className={styles.tag} key={tag}>
            {tag}
          </span>
        ))}
      </div>
      {project.githubUrl ? (
        <a
          className={styles.repo}
          href={project.githubUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          GitHub repository ↗
        </a>
      ) : null}
    </article>
  );
}

