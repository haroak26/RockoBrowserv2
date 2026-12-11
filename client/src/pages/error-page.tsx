import { StatusAction, StatusPage } from "@/components/StatusPage";

export function ErrorPage() {
  return (
    <StatusPage
      title="Something went wrong"
      description="An unexpected error occurred. Try refreshing the page or come back later."
      actions={
        <StatusAction onClick={() => window.location.reload()}>Refresh page</StatusAction>
      }
    />
  );
}
