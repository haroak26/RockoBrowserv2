import { StatusAction, StatusPage } from "@/components/StatusPage";
import { useNetworkStatus } from "@/hooks/useNetworkStatus";

export function OfflinePage() {
  const { refresh } = useNetworkStatus();

  return (
    <StatusPage
      title="No internet connection"
      description="You appear to be offline. Check your connection and try again."
      actions={<StatusAction onClick={refresh}>Try again</StatusAction>}
    />
  );
}
