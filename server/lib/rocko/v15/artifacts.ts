export type ArtifactKind = "slides" | "document" | "sheet" | "image" | "pdf" | "other";

export type ArtifactStatus =
  | "generating"
  | "importing"
  | "preview"
  | "ready"
  | "failed";

export interface ArtifactSetup {
  toolkit: string;
  name: string;
  reason: string;
  url?: string;
}

export interface Artifact {
  id: string;
  kind: ArtifactKind;
  title: string;
  provider: string;
  status: ArtifactStatus;
  previewUrl?: string;
  editorUrl?: string;
  nativeUrl?: string;
  embedUrl?: string;
  downloadUrl?: string;
  importTarget?: string | null;
  message?: string;
  setup?: ArtifactSetup;
}

export interface ArtifactResult {
  handled: boolean;
  artifact?: Artifact;
  setup?: ArtifactSetup;
  answer: string;
}
