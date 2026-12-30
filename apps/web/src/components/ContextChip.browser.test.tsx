import { FileIcon } from "lucide-react";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { BUBBLE_CHIP_CLASS_NAME } from "./chat/TimelineUserMessageRow.logic";
import { ContextChip, ContextChipLabel } from "./ContextChip";
import { ContextChipPopover } from "./contextChipParts";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";

// An empty inline-block's bottom edge sits on the baseline of the line it is in.
function BaselineMarker(props: { id: string }) {
  return <span data-baseline={props.id} className="inline-block size-0" />;
}

function applyRootTheme(options: {
  dark: boolean;
  userMessageColor: string;
  userMessageTone?: "light" | "dark";
  userMessageSurface?: string;
  userMessageForeground?: string;
}) {
  const root = document.documentElement;
  const previousClass = root.className;
  const previousColor = root.dataset.userMessageColor;
  const previousTone = root.dataset.userMessageTone;
  const previousVars = new Map(
    [
      "--context-chip-skill",
      "--context-chip-thread",
      "--context-chip-mention",
      "--user-message-surface",
      "--user-message-foreground",
    ].map((name) => [name, root.style.getPropertyValue(name)]),
  );

  root.classList.toggle("dark", options.dark);
  root.dataset.userMessageColor = options.userMessageColor;
  if (options.userMessageTone) {
    root.dataset.userMessageTone = options.userMessageTone;
  } else {
    delete root.dataset.userMessageTone;
  }
  root.style.setProperty("--context-chip-skill", options.dark ? "#e879f9" : "#86198f");
  root.style.setProperty("--context-chip-thread", options.dark ? "#60a5fa" : "#1d4ed8");
  root.style.setProperty("--context-chip-mention", options.dark ? "#93c5fd" : "#1e40af");
  if (options.userMessageSurface) {
    root.style.setProperty("--user-message-surface", options.userMessageSurface);
  } else {
    root.style.removeProperty("--user-message-surface");
  }
  if (options.userMessageForeground) {
    root.style.setProperty("--user-message-foreground", options.userMessageForeground);
  } else {
    root.style.removeProperty("--user-message-foreground");
  }

  return {
    [Symbol.dispose]() {
      root.className = previousClass;
      if (previousColor === undefined) delete root.dataset.userMessageColor;
      else root.dataset.userMessageColor = previousColor;
      if (previousTone === undefined) delete root.dataset.userMessageTone;
      else root.dataset.userMessageTone = previousTone;
      for (const [name, value] of previousVars) {
        if (value) root.style.setProperty(name, value);
        else root.style.removeProperty(name);
      }
    },
  };
}

function BubbleChipsFixture() {
  return (
    <div
      data-user-message-bubble=""
      className={`bg-message text-message-foreground ${BUBBLE_CHIP_CLASS_NAME}`}
    >
      <ContextChip kind="mention" render={<button type="button" />}>
        <FileIcon />
        <ContextChipLabel>mention-chip</ContextChipLabel>
      </ContextChip>
      <ContextChipPopover
        kind="skill"
        icon={<FileIcon />}
        label="skill-chip"
        accessibleLabel="Skill skill-chip"
      >
        <p data-testid="popover-detail">detail</p>
      </ContextChipPopover>
      <ContextChipPopover
        kind="neutral"
        accent="#d97757"
        icon={<FileIcon />}
        label="model-chip"
        accessibleLabel="Model model-chip"
      >
        <p>model detail</p>
      </ContextChipPopover>
      <Tooltip>
        <TooltipTrigger
          render={
            <ContextChip kind="thread" render={<button type="button" />}>
              <FileIcon />
              <ContextChipLabel>thread-chip</ContextChipLabel>
            </ContextChip>
          }
        />
        <TooltipPopup>thread detail</TooltipPopup>
      </Tooltip>
    </div>
  );
}

describe("ContextChip", () => {
  it("sets its label on the sentence baseline at the sentence size without growing the line", async () => {
    await using screen = await render(
      <p className="w-[60ch] text-sm leading-relaxed">
        Open
        <BaselineMarker id="text" /> the{" "}
        <ContextChip kind="mention" render={<button type="button" />}>
          <FileIcon />
          <ContextChipLabel>
            src/
            <BaselineMarker id="chip" />
            Typography.tsx
          </ContextChipLabel>
        </ContextChip>{" "}
        file
      </p>,
    );
    const paragraph = screen.container.querySelector("p")!;
    const label = screen.container.querySelector<HTMLElement>('[data-slot="context-chip-label"]')!;
    const baseline = (id: string) =>
      screen.container.querySelector(`[data-baseline="${id}"]`)!.getBoundingClientRect().bottom;

    expect(getComputedStyle(label).fontSize).toBe(getComputedStyle(paragraph).fontSize);
    expect(Math.abs(baseline("chip") - baseline("text"))).toBeLessThanOrEqual(0.5);
    expect(paragraph.getBoundingClientRect().height).toBeCloseTo(
      Number.parseFloat(getComputedStyle(paragraph).lineHeight),
      0,
    );
  });

  it.each([
    {
      name: "light mode with black preset",
      dark: false,
      userMessageColor: "black",
    },
    {
      name: "light mode with custom dark bubble",
      dark: false,
      userMessageColor: "custom",
      userMessageTone: "dark" as const,
      userMessageSurface: "#18181b",
      userMessageForeground: "#fafafa",
    },
    {
      name: "dark mode with custom light bubble",
      dark: true,
      userMessageColor: "custom",
      userMessageTone: "light" as const,
      userMessageSurface: "#f4f4f5",
      userMessageForeground: "#18181b",
    },
  ])("inherits bubble chip ink for popover and tooltip chips in $name", async (scenario) => {
    using _theme = applyRootTheme(scenario);
    await using screen = await render(<BubbleChipsFixture />);

    const bubble = screen.container.querySelector<HTMLElement>("[data-user-message-bubble]")!;
    const expectedColor = getComputedStyle(bubble).color;

    for (const label of ["mention-chip", "skill-chip", "model-chip", "thread-chip"]) {
      const chip = screen.getByRole("button", { name: new RegExp(label) }).element();
      expect(getComputedStyle(chip).color, label).toBe(expectedColor);
    }

    if (!scenario.dark && scenario.userMessageColor === "black") {
      await userEvent.click(screen.getByRole("button", { name: /skill-chip/ }));
      const popup = page.getByTestId("popover-detail").element();
      expect(getComputedStyle(popup).getPropertyValue("--context-chip-message-ink").trim()).toBe(
        "",
      );
    }
  });

  it("keeps the category accent for popover chips in dark mode with black preset", async () => {
    using _theme = applyRootTheme({ dark: true, userMessageColor: "black" });
    await using screen = await render(<BubbleChipsFixture />);

    const skillChip = screen.getByRole("button", { name: /skill-chip/ }).element();
    expect(getComputedStyle(skillChip).color).toBe("rgb(232, 121, 249)");
  });
});
