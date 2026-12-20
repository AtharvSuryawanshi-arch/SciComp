import type { components } from "./schema";

type Schemas = components["schemas"];

export type SessionUser = Schemas["SessionUser"];
export type SessionPayload = Schemas["SessionPayload"];
export type AssetDescriptor = Schemas["AssetDescriptor"];
export type PublicCard = Schemas["PublicCard"];
export type PublicDetail = Schemas["PublicDetail"];
export type EditorPayload = Schemas["EditorPayload"];
export type ProjectStatus = Schemas["StatusEnum"];
export type OwnerProjectList = Schemas["OwnerProjectList"];
export type OwnerProjectPage = Schemas["OwnerProjectPage"];
export type PublicCardPage = Schemas["PublicCardPage"];
export type Tag = Schemas["Tag"];
export type AdminUser = Schemas["AdminUser"];
export type AdminUserPage = Schemas["AdminUserPage"];
export type AdminProject = Schemas["AdminProject"];
export type AdminProjectPage = Schemas["AdminProjectPage"];
export type AdminActivity = Schemas["AdminActivity"];
export type AdminActivityPage = Schemas["AdminActivityPage"];
export type RegisterRequest = Schemas["RegisterRequest"];
export type LoginRequest = Schemas["LoginRequest"];
export type PasswordChangeRequest = Schemas["PasswordChangeRequest"];
export type ErrorEnvelope = Schemas["ErrorEnvelope"];

export interface BundleMetadata {
  title: string;
  summary: string;
  tags: string[];
  githubUrl: string | null;
  explanationAssisted: boolean;
  coverAlt: string;
  bannerAlt: string;
  retained: {
    cover: string | null;
    banner: string | null;
    figures: string[];
  };
}

export interface UploadResult {
  payload: EditorPayload;
  etag: string | null;
}

