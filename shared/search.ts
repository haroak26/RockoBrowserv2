export interface WebSearchSource {
  title: string;
  url: string;
  publishDate: string | null;
  excerpt: string;
  imageUrl?: string;
  width?: number | null;
  height?: number | null;
}
