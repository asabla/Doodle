import type { Request, Response } from "./client.ts";

// This consumer receives validated messages from the conformance harness.
export function checkReply(request: Request, response: Response): void {
  if (response.kind === "error") {
    if (
      (response.code === "conflict") !==
      (response.currentRevision !== null)
    ) {
      throw new Error("Only a conflict carries the current revision");
    }
    return;
  }

  switch (response.kind) {
    case "capabilities":
      if (
        request.operation !== "discover" ||
        !response.operations.includes("changes")
      ) {
        throw new Error("Missing change feed");
      }
      break;
    case "saved":
      if (
        request.operation !== "editNote" ||
        response.note.id !== request.id ||
        response.note.revision !== request.expectedRevision + 1 ||
        response.note.text !== request.text
      ) {
        throw new Error("Unexpected saved revision");
      }
      break;
    case "resolved":
      if (
        request.operation !== "resolve" ||
        response.reference.sourceVersionId !== request.sourceVersionId
      ) {
        throw new Error("A citation moved to a different source version");
      }
      break;
    case "changes":
      if (
        request.operation !== "changes" ||
        response.items.length > request.limit
      ) {
        throw new Error("Invalid change page");
      }
      break;
    case "cancellation":
      if (
        request.operation !== "cancel" ||
        response.job.id !== request.id ||
        response.job.status !== "cancelled"
      ) {
        throw new Error("Unexpected cancellation");
      }
      break;
    default:
      response satisfies never;
      throw new Error("Unhandled response");
  }
}
