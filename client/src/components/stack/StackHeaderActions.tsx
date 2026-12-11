import { StackAccountMenu } from "./StackAccountMenu";
import { StackPreferences } from "./StackPreferences";

/** Account + appearance controls shared by every WaitBase header. */
export function StackHeaderActions() {
  return (
    <div className="flex items-center gap-1">
      <StackAccountMenu />
      <StackPreferences />
    </div>
  );
}
