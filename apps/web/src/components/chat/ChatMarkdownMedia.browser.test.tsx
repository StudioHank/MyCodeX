import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  type AssetAccessError,
  type AssetCreateUrlResult,
  AssetPreviewTypeValidationError,
  AssetWorkspaceAssetInspectionError,
  AssetWorkspaceAssetNotFoundError,
  AssetWorkspacePathValidationError,
  EnvironmentId,
  ThreadId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { markdownTree } from "~/markdown/wordsHast";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { ChatMarkdownAssetImage, markdownImageCopy } from "./ChatMarkdownMedia";

// Every evaluation of the URL query is one mint: the first read, then one per refresh.
const assetQuery = vi.hoisted(() => ({
  mints: 0,
  result: null as null | (() => AsyncResult.AsyncResult<AssetCreateUrlResult, AssetAccessError>),
}));
vi.mock(import("~/state/assets"), async (original) => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const createUrl = Atom.family((_key: string) =>
    Atom.make(() => {
      assetQuery.mints += 1;
      if (assetQuery.result !== null) return assetQuery.result();
      return AsyncResult.success<AssetCreateUrlResult, AssetAccessError>({
        relativeUrl:
          "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
        expiresAt: Number.MAX_SAFE_INTEGER,
      });
    }).pipe(Atom.keepAlive),
  );
  const actual = await original();
  return {
    ...actual,
    assetEnvironment: {
      ...actual.assetEnvironment,
      createUrl: (target: { readonly input: unknown }) => createUrl(JSON.stringify(target.input)),
    },
  };
});
vi.mock(import("~/state/session"), async (original) => {
  const { Option } = await import("effect");
  const { PrimaryConnectionTarget } = await import("@t3tools/client-runtime/connection");
  const { EnvironmentId } = await import("@t3tools/contracts");
  const target = new PrimaryConnectionTarget({
    environmentId: EnvironmentId.make("environment-1"),
    label: "Local",
    httpBaseUrl: "http://localhost:1",
    wsBaseUrl: "ws://localhost:1",
  });
  const prepared: PreparedConnection = {
    environmentId: target.environmentId,
    label: target.label,
    httpBaseUrl: target.httpBaseUrl,
    socketUrl: target.wsBaseUrl,
    httpAuthorization: null,
    target,
  };
  return {
    ...(await original()),
    usePreparedConnection: () => Option.some(prepared),
  };
});
vi.mock(import("~/state/filesystem"), async (original) => ({
  ...(await original()),
  useFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false, error: null }),
}));

describe("ChatMarkdownAssetImage", () => {
  it("does not re-mint an unchanged workspace image's URL on remount", async () => {
    assetQuery.mints = 0;
    assetQuery.result = null;
    const image = (
      <ChatMarkdownAssetImage
        environmentId={EnvironmentId.make("environment-1")}
        resource={{
          _tag: "workspace-file",
          threadId: ThreadId.make("thread-1"),
          path: "docs/diagram.png",
        }}
        alt="diagram"
        workspaceMutationId="mutation-1"
      />
    );

    {
      await using screen = await render(image);
      await expect.element(screen.getByRole("img", { name: "diagram" })).toBeInTheDocument();
    }
    // The first mount at a known revision re-mints the cached URL once.
    expect(assetQuery.mints).toBe(2);

    await using screen = await render(<ChatMarkdownAssetImage {...image.props} />);
    await expect.element(screen.getByRole("img", { name: "diagram" })).toBeInTheDocument();
    expect(assetQuery.mints).toBe(2);
  });

  it.each([
    [
      "not-found",
      (resource: {
        readonly _tag: "draft-workspace-file";
        readonly cwd: string;
        readonly path: string;
      }) => new AssetWorkspaceAssetNotFoundError({ resource, checkedPath: "C:/secret/hidden.png" }),
      "File not found or moved",
      false,
    ],
    [
      "unsupported-type",
      (resource: {
        readonly _tag: "draft-workspace-file";
        readonly cwd: string;
        readonly path: string;
      }) => new AssetPreviewTypeValidationError({ resource }),
      "Unsupported file type",
      true,
    ],
    [
      "invalid-path",
      (resource: {
        readonly _tag: "draft-workspace-file";
        readonly cwd: string;
        readonly path: string;
      }) => new AssetWorkspacePathValidationError({ resource, cause: "C:/secret/reason" }),
      "Invalid path",
      false,
    ],
    [
      "inspection-failed",
      (resource: {
        readonly _tag: "draft-workspace-file";
        readonly cwd: string;
        readonly path: string;
      }) =>
        new AssetWorkspaceAssetInspectionError({
          resource,
          cause: new Error("EACCES C:/secret/stack"),
        }),
      "Failed to read file",
      true,
    ],
  ] as const)(
    "shows a short %s reason without leaking internal paths",
    async (tag, makeError, expectedDetail, standalone) => {
      const resource = {
        _tag: "draft-workspace-file" as const,
        cwd: "C:/secret",
        path: `C:/secret/${tag}.png`,
      };
      assetQuery.result = () => AsyncResult.failure(Cause.fail(makeError(resource)));
      try {
        await using screen = await render(
          <ChatMarkdownAssetImage
            environmentId={EnvironmentId.make("environment-1")}
            resource={resource}
            alt={`shot-${tag}`}
            standalone={standalone}
          />,
        );
        expect(screen.container.textContent).toContain("Image unavailable");
        expect(screen.container.textContent).toContain(`shot-${tag}`);
        expect(screen.container.textContent).toContain(expectedDetail);
        expect(screen.container.textContent).not.toContain("C:/secret");
      } finally {
        assetQuery.result = null;
      }
    },
  );

  it("shows only the generic unavailable label for unknown asset errors", async () => {
    const resource = {
      _tag: "draft-workspace-file" as const,
      cwd: "C:/secret",
      path: "C:/secret/unknown.png",
    };
    assetQuery.result = () => AsyncResult.failure(Cause.die(new Error("C:/secret/oops")));
    try {
      await using screen = await render(
        <ChatMarkdownAssetImage
          environmentId={EnvironmentId.make("environment-1")}
          resource={resource}
          alt="shot-unknown"
          standalone={false}
        />,
      );
      expect(screen.container.textContent).toBe("Image unavailable · shot-unknown");
      expect(screen.container.textContent).not.toContain("C:/secret");
    } finally {
      assetQuery.result = null;
    }
  });
});

describe("markdownImageCopy", () => {
  it("copies an image whose path has a space as Markdown that is still that image", () => {
    // Raw HTML <img> and <picture> sources reach the copy with the space unencoded.
    const copied = markdownImageCopy("Shot", "/work/my shot.png", undefined);
    const [block] = markdownTree(copied).children;
    const images =
      block?.type === "element" && block.tagName === "p"
        ? block.children.filter((node) => node.type === "element" && node.tagName === "img")
        : [];
    expect(
      images.map((image) => image.type === "element" && decodeURI(String(image.properties.src))),
    ).toEqual(["/work/my shot.png"]);
  });
});
