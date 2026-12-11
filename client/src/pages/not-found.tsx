import { useUser } from "@/hooks/use-user";
import { StatusAction, StatusPage } from "@/components/StatusPage";

export default function NotFound() {
  const { data: user } = useUser();

  return (
    <StatusPage
      title="Page not found"
      description="The page you're looking for doesn't exist or has been moved."
      actions={
        <StatusAction href={user ? "/workspaces/home" : "/"}>Back to home</StatusAction>
      }
    />
  );
}
