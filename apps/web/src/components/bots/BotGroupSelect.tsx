import { useGT } from "gt-react";
import { FolderPlusIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { useBotGroupNameError, type BotGroupActionResult } from "./botGroups";
import type { BotSidebarGroup } from "./botSidebarPrefs";

export function BotGroupSelect({
  id,
  value,
  groups,
  disabled = false,
  className,
  onChange,
  onCreateGroup,
}: {
  readonly id: string;
  readonly value: string;
  readonly groups: readonly BotSidebarGroup[];
  readonly disabled?: boolean;
  readonly className?: string;
  readonly onChange: (groupId: string) => void;
  readonly onCreateGroup: (name: string) => Promise<BotGroupActionResult>;
}) {
  const gt = useGT();
  const validateName = useBotGroupNameError();
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const commitCreate = async () => {
    const trimmed = draft.trim();
    const issue = validateName(trimmed, groups);
    if (issue) {
      setError(issue);
      return;
    }
    setSaving(true);
    setError(null);
    const result = await onCreateGroup(trimmed);
    setSaving(false);
    if (result.ok) {
      if (result.createdGroupId) onChange(result.createdGroupId);
      setCreating(false);
      setDraft("");
      return;
    }
    if (result.error) setError(result.error);
  };

  if (creating) {
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-1.5">
          <Input
            autoFocus
            value={draft}
            disabled={saving}
            placeholder={gt("输入分组名称…")}
            aria-label={gt("新分组名称")}
            onChange={(event) => {
              setDraft(event.currentTarget.value);
              if (error) setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void commitCreate();
              } else if (event.key === "Escape") {
                event.preventDefault();
                setCreating(false);
                setDraft("");
                setError(null);
              }
            }}
          />
          <Button type="button" size="sm" disabled={saving} onClick={() => void commitCreate()}>
            {gt("确定")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={saving}
            onClick={() => {
              setCreating(false);
              setDraft("");
              setError(null);
            }}
          >
            {gt("取消")}
          </Button>
        </div>
        {error ? (
          <p role="alert" className="text-2xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value)}
        className={cn(
          "h-9 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none transition-colors disabled:opacity-50",
          className,
        )}
      >
        <option value="">{gt("其他 Bot")}</option>
        {groups.map((group) => (
          <option key={group.id} value={group.id}>
            {group.name}
          </option>
        ))}
      </select>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => {
          setCreating(true);
          setDraft("");
          setError(null);
        }}
        className="shrink-0"
      >
        <FolderPlusIcon className="size-3.5" />
        <span>{gt("新建分组")}</span>
      </Button>
    </div>
  );
}
