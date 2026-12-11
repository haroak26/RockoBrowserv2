import React, { useState } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { cn } from "@/lib/utils";

/**
 * Shared kanban board.
 *
 * Columns carry no card chrome of their own, the board sits directly on the
 * page and only the items are cards. Column headers reuse the PageHeader
 * typography (title + subtext + hairline) so a board reads like the rest of
 * the page. Colour tokens resolve through the community `--c-*` variables
 * when present and fall back to the app design tokens everywhere else.
 *
 * Passing `onItemDrop` makes the cards draggable between columns; without it
 * the board is read-only and adds no interaction of its own.
 */

export type KanbanItem = { id: string };

export type KanbanColumn<T extends KanbanItem> = {
  id: string;
  label: React.ReactNode;
  description?: React.ReactNode;
  items: T[];
  empty?: React.ReactNode;
  footer?: React.ReactNode;
  /** Replaces the item count in the column header (e.g. a "New" button). */
  action?: React.ReactNode;
};

export function Kanban<T extends KanbanItem>({
  columns,
  renderItem,
  className,
  columnClassName,
  cardClassName,
  listClassName,
  onItemClick,
  onItemDrop,
  showHeaders = true,
}: {
  columns: KanbanColumn<T>[];
  renderItem: (item: T) => React.ReactNode;
  className?: string;
  columnClassName?: string;
  cardClassName?: string;
  /** Extra classes for the list of cards (e.g. a max-height with scroll). */
  listClassName?: string;
  /** Makes each card activatable (mouse and keyboard). */
  onItemClick?: (item: T) => void;
  /** Enables drag-and-drop; called with the dragged item and the target column. */
  onItemDrop?: (item: T, columnId: string) => void;
  /** Hides the column headers (label, description, count), for single-column views. */
  showHeaders?: boolean;
}) {
  const dndEnabled = Boolean(onItemDrop);
  const [activeItem, setActiveItem] = useState<T | null>(null);
  const [activeWidth, setActiveWidth] = useState<number | undefined>(undefined);

  const sensors = useSensors(
    // A small distance keeps plain clicks (edit, move, delete) working.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );

  const handleDragStart = (event: DragStartEvent) => {
    const id = String(event.active.id);
    const item =
      columns.flatMap((column) => column.items).find((candidate) => candidate.id === id) ?? null;
    setActiveItem(item);
    setActiveWidth(event.active.rect.current.initial?.width ?? undefined);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const item = activeItem;
    setActiveItem(null);
    setActiveWidth(undefined);
    if (!item || !event.over) return;
    const target = columns.find((column) => column.id === String(event.over?.id));
    if (!target) return;
    onItemDrop?.(item, target.id);
  };

  const clearDrag = () => {
    setActiveItem(null);
    setActiveWidth(undefined);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      // Keep the columns exactly where they are while dragging, dnd-kit's
      // edge auto-scroll slid the board left and right under the pointer.
      autoScroll={false}
      onDragStart={dndEnabled ? handleDragStart : undefined}
      onDragEnd={dndEnabled ? handleDragEnd : undefined}
      onDragCancel={clearDrag}
    >
      <div className={cn("flex w-full items-start gap-6 overflow-x-auto pb-8", className)}>
        {columns.map((column) => (
          <KanbanColumn
            key={column.id}
            column={column}
            renderItem={renderItem}
            columnClassName={columnClassName}
            cardClassName={cardClassName}
            listClassName={listClassName}
            onItemClick={onItemClick}
            dndEnabled={dndEnabled}
            showHeaders={showHeaders}
          />
        ))}
      </div>

      {/* No drop animation: the board relocates the card optimistically, so
          animating the overlay back to its old spot would flicker. */}
      <DragOverlay dropAnimation={null}>
        {activeItem ? (
          <div
            style={activeWidth ? { width: activeWidth } : undefined}
            className={cn(
              "rounded-[12px] border border-[var(--c-border,hsl(var(--border)))] bg-[var(--c-panel,hsl(var(--background)))] p-3 shadow-floating",
              cardClassName,
            )}
          >
            {renderItem(activeItem)}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function KanbanColumn<T extends KanbanItem>({
  column,
  renderItem,
  columnClassName,
  cardClassName,
  listClassName,
  onItemClick,
  dndEnabled,
  showHeaders,
}: {
  column: KanbanColumn<T>;
  renderItem: (item: T) => React.ReactNode;
  columnClassName?: string;
  cardClassName?: string;
  listClassName?: string;
  onItemClick?: (item: T) => void;
  dndEnabled: boolean;
  showHeaders: boolean;
}) {
  const { setNodeRef } = useDroppable({ id: column.id, disabled: !dndEnabled });

  return (
    <section
      ref={setNodeRef}
      className={cn("flex min-w-[280px] flex-1 shrink-0 flex-col self-start", columnClassName)}
    >
      {showHeaders && (
        <header className="flex flex-col">
          <div className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2">
              <h2 className="truncate text-[14px] font-semibold leading-tight tracking-[-0.01em] text-[var(--c-fg,hsl(var(--foreground)))] max-md:text-[13px]">
                {column.label}
              </h2>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              {column.action ?? (
                <span className="text-[12px] font-medium leading-none tabular-nums text-[var(--c-muted,hsl(var(--fg-subtle)))]">
                  {column.items.length}
                </span>
              )}
            </span>
          </div>
          {column.description && (
            <p className="mt-1 truncate text-[12px] font-[450] leading-snug text-[var(--c-muted,hsl(var(--fg-subtle)))]">
              {column.description}
            </p>
          )}
          <div className="mt-2.5 h-px bg-[var(--c-edge,hsl(var(--border)))]" />
        </header>
      )}

      <div
        className={cn(
          "mt-3 flex flex-col gap-3",
          listClassName,
        )}
      >
        {column.items.map((item) => (
          <KanbanCard
            key={item.id}
            item={item}
            renderItem={renderItem}
            cardClassName={cardClassName}
            onItemClick={onItemClick}
            dndEnabled={dndEnabled}
          />
        ))}
        {column.items.length === 0 && column.empty}
        {column.footer}
      </div>
    </section>
  );
}

function KanbanCard<T extends KanbanItem>({
  item,
  renderItem,
  cardClassName,
  onItemClick,
  dndEnabled,
}: {
  item: T;
  renderItem: (item: T) => React.ReactNode;
  cardClassName?: string;
  onItemClick?: (item: T) => void;
  dndEnabled: boolean;
}) {
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: item.id,
    disabled: !dndEnabled,
  });

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      {...(onItemClick
        ? {
            role: "button",
            tabIndex: 0,
            onClick: () => onItemClick(item),
            onKeyDown: (event: React.KeyboardEvent) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              onItemClick(item);
            },
          }
        : {})}
      className={cn(
        "rounded-[12px] border border-[var(--c-border,hsl(var(--border)))] bg-[var(--c-panel,hsl(var(--background)))] p-3",
        (onItemClick || dndEnabled) &&
          "transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring)/0.35)]",
        onItemClick && "cursor-pointer hover:border-[hsl(var(--border-strong))]",
        dndEnabled && "cursor-grab",
        isDragging && "opacity-40",
        cardClassName,
      )}
    >
      {renderItem(item)}
    </div>
  );
}
