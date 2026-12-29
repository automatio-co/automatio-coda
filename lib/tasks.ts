import * as sdk from "@superhuman/plugins-sdk";
import { failureText, get, isOwnMessage, post, statusOf } from "./api";

export interface TaskRow {
  taskId: string;
  status: string;
  done: boolean;
  result?: string;
  question?: string;
  creditsSpent?: number;
}

interface TaskAnswer {
  jobId?: string;
  status?: string;
  result?: unknown;
  creditsSpent?: number;
  awaitingInput?: unknown;
}

const STATUS_LABEL: Record<string, string> = {
  queued: "Running",
  running: "Running",
  awaiting_input: "Needs your answer",
  completed: "Done",
  failed: "Failed",
  cancelled: "Stopped",
};

function asText(value: unknown): string | undefined {
  if (value === null || value === undefined || value === "") {
    return;
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

function questionText(value: unknown): string | undefined {
  if (value && typeof value === "object") {
    const { question, message, prompt } = value as Record<string, unknown>;
    const words = [question, message, prompt].find(
      (part) => typeof part === "string"
    );
    if (words) {
      return words as string;
    }
  }
  return asText(value);
}

export function toTaskRow(answer: TaskAnswer, taskId?: string): TaskRow {
  const id = answer.jobId ?? taskId;
  if (!id) {
    throw new sdk.UserVisibleError(
      "Automatio did not return a task ID. Look at your chats on automatio.ai before you start the task again."
    );
  }
  const status = answer.status ?? "running";
  return {
    taskId: id,
    status: STATUS_LABEL[status] ?? status,
    done: ["completed", "failed", "cancelled"].includes(status),
    result: asText(answer.result),
    question: questionText(answer.awaitingInput),
    creditsSpent: answer.creditsSpent,
  };
}

export async function readTask(
  context: sdk.ExecutionContext,
  taskId: string
): Promise<TaskRow> {
  const id = taskId.trim();
  if (!id) {
    throw new sdk.UserVisibleError("Give the ID of a task.");
  }
  const answer = await get<TaskAnswer>(
    context,
    `/api/v1/agent/${encodeURIComponent(id)}`
  );
  return toTaskRow(answer, id);
}

/** No answer, or a gateway's answer: the task may or may not have started. */
function outcomeUnknown(error: unknown): boolean {
  if (isOwnMessage(error)) {
    return false;
  }
  const status = statusOf(error);
  return status === undefined || status >= 500;
}

/**
 * Starts a task once. A lost connection is tried again with the SAME key, so our
 * API returns the task that already runs and never starts a second paid one.
 */
export async function startTask(
  context: sdk.ExecutionContext,
  input: { goal: string; onceKey?: string; continueFrom?: string }
): Promise<TaskRow> {
  const goal = input.goal.trim();
  if (!goal) {
    throw new sdk.UserVisibleError("Say what the task should do.");
  }
  const onceKey = input.onceKey?.trim();
  const payload: Record<string, unknown> = {
    goal,
    idempotencyKey: onceKey
      ? `docs-key-${onceKey}`
      : `docs-run-${context.invocationToken}`,
  };
  const continueFrom = input.continueFrom?.trim();
  if (continueFrom) {
    payload.conversationId = continueFrom;
  }
  try {
    return toTaskRow(await post<TaskAnswer>(context, "/api/v1/agent", payload));
  } catch (error) {
    if (!outcomeUnknown(error)) {
      throw error;
    }
  }
  try {
    return toTaskRow(await post<TaskAnswer>(context, "/api/v1/agent", payload));
  } catch (error) {
    if (!outcomeUnknown(error)) {
      throw error;
    }
    throw new sdk.UserVisibleError(
      onceKey
        ? `${failureText(error)} The task may be running already. Pressing the button again with the same task key is safe: it never starts a second task.`
        : "The connection to Automatio was lost, and the task may be running already. Look at your chats on automatio.ai before you start it again."
    );
  }
}
