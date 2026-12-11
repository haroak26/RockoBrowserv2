import {
  ChatFeedback01Icon,
  CommentAdd01Icon,
  CustomerService01Icon,
  FavouriteIcon,
  HelpCircleIcon,
  Idea01Icon,
  Message01Icon,
  SparklesIcon,
} from '@hugeicons/core-free-icons';
import type { IconSvgElement } from '@hugeicons/react';
import type { WidgetLauncherIcon } from '@shared/widget';

/** Preset launcher marks, keyed by the values stored in the widget config. */
export const WIDGET_LAUNCHER_ICON_COMPONENTS: Record<WidgetLauncherIcon, IconSvgElement> = {
  chat: ChatFeedback01Icon,
  message: Message01Icon,
  comment: CommentAdd01Icon,
  idea: Idea01Icon,
  sparkle: SparklesIcon,
  help: HelpCircleIcon,
  heart: FavouriteIcon,
  support: CustomerService01Icon,
};
