import { ModalCard } from "@/components/ds";

/**
 * Dialog for the community insight boards (feedback, roadmap, changelog).
 * Thin wrapper over the shared ModalCard so these flows use the one popup
 * design used across the app.
 */
export function InsightsDialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <ModalCard
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      footer={footer}
    >
      {children}
    </ModalCard>
  );
}
