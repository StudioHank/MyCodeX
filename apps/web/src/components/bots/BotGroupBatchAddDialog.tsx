import type { BotId, BotRecord } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { SearchIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { BotAvatar } from "./BotAvatar";
import type { BotSidebarGroup } from "./botSidebarPrefs";

export function BotGroupBatchAddDialog({
  group,
  bots,
  groupByBotId,
  busy = false,
  onClose,
  onSubmit,
}: {
  readonly group: BotSidebarGroup | null;
  readonly bots: readonly BotRecord[];
  readonly groupByBotId: ReadonlyMap<string, BotSidebarGroup>;
  readonly busy?: boolean;
  readonly onClose: () => void;
  readonly onSubmit: (groupId: string, botIds: readonly BotId[]) => void;
}) {
  const gt = useGT();
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<BotId>>(() => new Set());
  const [search, setSearch] = useState("");

  if (!group) return null;

  const candidates = bots.filter((bot) => !group.botIds.includes(bot.id));
  const folded = search.trim().toLocaleLowerCase();
  const visible = folded
    ? candidates.filter(
        (bot) =>
          bot.name.toLocaleLowerCase().includes(folded) ||
          (bot.roleTitle ?? "").toLocaleLowerCase().includes(folded),
      )
    : candidates;

  const toggle = (botId: BotId) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(botId)) next.delete(botId);
      else next.add(botId);
      return next;
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{gt("添加 Bot 到「{name}」", { name: group.name })}</DialogTitle>
          <DialogDescription>
            {gt("勾选需要归入此分组的 Bot，其他分组的成员会自动移入。")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-2.5">
            {candidates.length > 5 ? (
              <div className="flex h-8.5 items-center gap-2 rounded-lg border border-input bg-background px-2.5 focus-within:border-ring">
                <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <input
                  type="text"
                  value={search}
                  placeholder={gt("搜索 Bot…")}
                  aria-label={gt("搜索可添加的 Bot")}
                  onChange={(event) => setSearch(event.currentTarget.value)}
                  className="w-full min-w-0 border-0 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground/70"
                />
              </div>
            ) : null}

            {candidates.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                {gt("所有 Bot 都已在此分组中")}
              </p>
            ) : visible.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                {gt("没有匹配的 Bot")}
              </p>
            ) : (
              <ul className="max-h-72 space-y-1 overflow-y-auto pr-1">
                {visible.map((bot) => {
                  const checked = selectedIds.has(bot.id);
                  const currentGroup = groupByBotId.get(bot.id);
                  return (
                    <li key={bot.id}>
                      <label className="flex cursor-pointer items-center justify-between gap-2.5 rounded-lg px-2 py-1.5 hover:bg-muted/60">
                        <span className="flex min-w-0 flex-1 items-center gap-2.5">
                          <Checkbox checked={checked} onCheckedChange={() => toggle(bot.id)} />
                          <BotAvatar {...bot} size="sm" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-foreground">
                              {bot.name}
                            </span>
                            {bot.roleTitle ? (
                              <span className="block truncate text-2xs text-muted-foreground">
                                {bot.roleTitle}
                              </span>
                            ) : null}
                          </span>
                        </span>
                        {currentGroup ? (
                          <span className="max-w-24 shrink-0 truncate rounded-sm border border-border/70 bg-card px-1.5 py-0.5 text-2xs text-muted-foreground">
                            {currentGroup.name}
                          </span>
                        ) : null}
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            {gt("取消")}
          </Button>
          <Button
            type="button"
            disabled={busy || selectedIds.size === 0}
            onClick={() => onSubmit(group.id, [...selectedIds])}
          >
            {gt("移入 {count} 个 Bot", { count: selectedIds.size })}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
