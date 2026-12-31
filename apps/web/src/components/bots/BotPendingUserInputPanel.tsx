import { useAtomValue } from "@effect/atom-react";
import {
  buildPendingUserInputAnswers,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  ThreadId,
  type BotId,
  type BotPendingUserInput,
  type BotSessionId,
  type EnvironmentId,
  type ProviderUserInputAnswers,
  type RuntimeRequestId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useRef, useState } from "react";

import { derivePendingUserInputProgress } from "../../pendingUserInput";
import type { PendingUserInput } from "../../session-logic";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ComposerBanner } from "../chat/ComposerBanner";
import { ComposerPendingUserInputPanel } from "../chat/ComposerPendingUserInputPanel";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

export type BotPendingUserInputTarget =
  | {
      readonly kind: "session";
      readonly botId: BotId;
      readonly sessionId: BotSessionId;
    }
  | {
      readonly kind: "dispatch";
      readonly dispatchId: string;
    };

function toPendingUserInput(input: BotPendingUserInput): PendingUserInput {
  return {
    requestId: input.requestId,
    createdAt: input.createdAt,
    questions: input.questions.map((question) => ({
      ...question,
      multiSelect: question.multiSelect ?? false,
    })),
    responseCapability: input.responseCapability,
    dismissible: input.dismissible,
  };
}

export function BotPendingUserInputPanel({
  environmentId,
  target,
  pendingUserInputs,
  cwd,
  disabled = false,
  variant = "dock",
}: {
  readonly environmentId: EnvironmentId;
  readonly target: BotPendingUserInputTarget;
  readonly pendingUserInputs: ReadonlyArray<BotPendingUserInput>;
  readonly cwd?: string | undefined;
  readonly disabled?: boolean;
  readonly variant?: "dock" | "inline";
}) {
  const gt = useGT();
  const respondToUserInput = useAtomCommand(serverEnvironment.respondToBotUserInput);
  const canOperate = useAtomValue(
    serverEnvironment.respondToBotUserInput.permissionAtom(environmentId),
  );
  const [draftsByRequestId, setDraftsByRequestId] = useState<
    Record<string, Record<string, PendingUserInputDraftAnswer>>
  >({});
  const [questionIndexByRequestId, setQuestionIndexByRequestId] = useState<Record<string, number>>(
    {},
  );
  const [respondingIds, setRespondingIds] = useState<RuntimeRequestId[]>([]);
  const [errorByRequestId, setErrorByRequestId] = useState<Record<string, string>>({});
  const latestDraftsRef = useRef<Record<string, Record<string, PendingUserInputDraftAnswer>>>({});

  const activeRequest = pendingUserInputs[0];
  if (!activeRequest) return null;

  const requestKey = String(activeRequest.requestId);
  const answers = draftsByRequestId[requestKey] ?? {};
  const questionIndex = questionIndexByRequestId[requestKey] ?? 0;
  const isResponding = respondingIds.includes(activeRequest.requestId);
  const error = errorByRequestId[requestKey] ?? null;
  const effectiveDisabled = disabled || !canOperate;
  const panelPrompt = toPendingUserInput(activeRequest);
  const progress = derivePendingUserInputProgress(panelPrompt.questions, answers, questionIndex);
  const activeQuestion = progress.activeQuestion;
  const showCustomInput = activeQuestion !== null && activeQuestion.allowCustomAnswer !== false;
  const showActionBar =
    activeQuestion !== null &&
    (activeQuestion.multiSelect ||
      activeQuestion.options.length === 0 ||
      activeQuestion.required === false ||
      panelPrompt.questions.length > 1 ||
      showCustomInput);

  const threadRef = {
    environmentId,
    threadId: ThreadId.make(
      target.kind === "session"
        ? `bot:${target.botId}:${target.sessionId}`
        : `bot-dispatch:${target.dispatchId}`,
    ),
  };

  const setDraftForQuestion = (
    questionId: string,
    updater: (
      question: NonNullable<typeof activeQuestion>,
      current: PendingUserInputDraftAnswer | undefined,
    ) => PendingUserInputDraftAnswer,
  ) => {
    const question = panelPrompt.questions.find((item) => item.id === questionId);
    if (!question) return;
    const currentRequestDrafts =
      latestDraftsRef.current[requestKey] ?? draftsByRequestId[requestKey] ?? {};
    const nextRequestDrafts = {
      ...currentRequestDrafts,
      [questionId]: updater(question, currentRequestDrafts[questionId]),
    };
    const nextAll = { ...latestDraftsRef.current, [requestKey]: nextRequestDrafts };
    latestDraftsRef.current = nextAll;
    setDraftsByRequestId(nextAll);
    setErrorByRequestId((current) => {
      if (!(requestKey in current)) return current;
      const { [requestKey]: _removed, ...rest } = current;
      return rest;
    });
  };

  const submitPayload = async (resolvedAnswers?: ProviderUserInputAnswers) => {
    if (effectiveDisabled || isResponding) return;
    setErrorByRequestId((current) => {
      if (!(requestKey in current)) return current;
      const { [requestKey]: _removed, ...rest } = current;
      return rest;
    });
    setRespondingIds((current) =>
      current.includes(activeRequest.requestId) ? current : [...current, activeRequest.requestId],
    );
    const input =
      target.kind === "session"
        ? {
            kind: "session" as const,
            botId: target.botId,
            sessionId: target.sessionId,
            requestId: activeRequest.requestId,
            ...(resolvedAnswers !== undefined ? { answers: resolvedAnswers } : {}),
          }
        : {
            kind: "dispatch" as const,
            dispatchId: target.dispatchId,
            requestId: activeRequest.requestId,
            ...(resolvedAnswers !== undefined ? { answers: resolvedAnswers } : {}),
          };
    const result = await respondToUserInput({ environmentId, input });
    setRespondingIds((current) => current.filter((id) => id !== activeRequest.requestId));
    if (result._tag === "Failure") {
      setErrorByRequestId((current) => ({
        ...current,
        [requestKey]: gt("提交失败，请检查网络后重试。"),
      }));
      return;
    }
    if (!result.value.accepted) {
      setErrorByRequestId((current) => ({
        ...current,
        [requestKey]: gt("当前提问已失效或正在处理中，请刷新状态后重试。"),
      }));
      return;
    }
    const { [requestKey]: _dropped, ...remainingDrafts } = latestDraftsRef.current;
    latestDraftsRef.current = remainingDrafts;
    setDraftsByRequestId(remainingDrafts);
  };

  const handleToggleOption = (questionId: string, optionValue: string) => {
    setDraftForQuestion(questionId, (question, current) =>
      togglePendingUserInputOptionSelection(question, current, optionValue),
    );
  };

  const handleCustomAnswerChange = (questionId: string, value: string) => {
    setDraftForQuestion(questionId, (question, current) =>
      setPendingUserInputCustomAnswer(question, current, value),
    );
  };

  const handleAdvance = () => {
    if (effectiveDisabled || isResponding) return;
    const currentDrafts =
      latestDraftsRef.current[requestKey] ?? draftsByRequestId[requestKey] ?? {};
    const currentIndex = questionIndexByRequestId[requestKey] ?? 0;
    const currentProgress = derivePendingUserInputProgress(
      panelPrompt.questions,
      currentDrafts,
      currentIndex,
    );
    if (!currentProgress.isLastQuestion) {
      if (!currentProgress.canAdvance) return;
      setQuestionIndexByRequestId((current) => ({
        ...current,
        [requestKey]: currentIndex + 1,
      }));
      return;
    }
    const built = buildPendingUserInputAnswers(panelPrompt.questions, currentDrafts);
    if (built === null) return;
    void submitPayload(built);
  };

  const handlePrevious = () => {
    if (questionIndex <= 0) return;
    setQuestionIndexByRequestId((current) => ({
      ...current,
      [requestKey]: Math.max(0, questionIndex - 1),
    }));
  };

  const handleDismiss = (requestId: RuntimeRequestId) => {
    if (requestId !== activeRequest.requestId || !activeRequest.dismissible) return;
    void submitPayload(undefined);
  };

  const body = (
    <div data-bot-pending-user-input={requestKey}>
      <ComposerPendingUserInputPanel
        pendingUserInputs={[panelPrompt]}
        cwd={cwd}
        threadRef={threadRef}
        disabled={effectiveDisabled}
        respondingRequestIds={respondingIds}
        answers={answers}
        questionIndex={questionIndex}
        onToggleOption={handleToggleOption}
        onAdvance={handleAdvance}
        onDismiss={handleDismiss}
      />
      {showActionBar ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border-decorative px-4 py-2">
          {showCustomInput && activeQuestion ? (
            <Input
              value={progress.customAnswer}
              disabled={effectiveDisabled || isResponding}
              aria-label={gt("自定义回答")}
              placeholder={
                activeQuestion.options.length > 0 ? gt("或输入自定义回答…") : gt("输入你的回答…")
              }
              onChange={(event) =>
                handleCustomAnswerChange(activeQuestion.id, event.currentTarget.value)
              }
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing)
                  return;
                event.preventDefault();
                handleAdvance();
              }}
              className="min-w-44 flex-1"
            />
          ) : (
            <span className="flex-1" />
          )}
          <div className="flex shrink-0 items-center gap-1.5">
            {panelPrompt.questions.length > 1 && questionIndex > 0 ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={effectiveDisabled || isResponding}
                onClick={handlePrevious}
              >
                {gt("上一题")}
              </Button>
            ) : null}
            {activeQuestion.required === false &&
            !progress.isComplete &&
            !progress.isLastQuestion ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={effectiveDisabled || isResponding}
                onClick={() =>
                  setQuestionIndexByRequestId((current) => ({
                    ...current,
                    [requestKey]: questionIndex + 1,
                  }))
                }
              >
                {gt("跳过")}
              </Button>
            ) : null}
            <Button
              type="button"
              size="xs"
              disabled={
                effectiveDisabled ||
                isResponding ||
                (progress.isLastQuestion ? !progress.isComplete : !progress.canAdvance)
              }
              onClick={handleAdvance}
            >
              {progress.isLastQuestion ? gt("提交") : gt("下一题")}
            </Button>
          </div>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="px-4 pb-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );

  if (variant === "inline") {
    return (
      <div className="mt-2 overflow-hidden rounded-2xl border border-border bg-background/95">
        {body}
      </div>
    );
  }

  return (
    <ComposerBanner.Dock>
      <ComposerBanner.Column>
        <ComposerBanner.Attachment>
          <ComposerBanner.Root data-bot-composer-top-drawer="true" variant="info">
            {body}
          </ComposerBanner.Root>
        </ComposerBanner.Attachment>
      </ComposerBanner.Column>
    </ComposerBanner.Dock>
  );
}
