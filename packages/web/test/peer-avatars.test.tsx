/**
 * The peer strip's avatars.
 *
 * The strip is the constrained surface: a circle is all a reader sees, so
 * the session name and details must be in the hover and accessibility tree.
 *
 * Three things are worth a test and the rest is not. The *label* is a pure
 * function of a reading, so it is asserted as one. One live case is the
 * strip following a **late marker** — a `client`, and then a `session`, that
 * arrive after a session's first state, which `samePresence` silently discards
 * if the comparison does not know about the field. They arrive as two updates
 * on purpose: each one moves exactly one of the two new comparisons, so
 * neutralising either alone turns this case red. The other live case is the
 * strip's **first frame after a document opens**: the shell reads presence over
 * `doc ?? directory`, the stored reading lags the connection by one effect, and
 * without `usePresence`'s room guard the strip's first painted frame is the
 * directory's roster — every session in the workspace — drawn as this
 * document's. Block renumbering is
 * deliberately not re-proved here: `doc-chrome.test.tsx` owns that invariant
 * over the same `usePresence` snapshot this strip reads.
 */

import { act, render } from "./react-render.js";
import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLayoutEffect } from "react";
import * as Y from "yjs";
import {
  applyAwarenessUpdate,
  Awareness,
  encodeAwarenessUpdate,
} from "y-protocols/awareness";
import { appendBlock, initDoc } from "@uberblick/schema";
import type { ReactElement } from "react";
import { StatusLine } from "../src/ui/document/EditorPane.js";
import { PeerCluster } from "../src/ui/status/PeerCluster.js";
import { usePresence } from "../src/ui/hooks.js";
import { groupAgentPresence, presenceLabel, samePresence } from "../src/ui/status/doc-chrome.js";
import type { RemotePresence } from "../src/ui/status/doc-chrome.js";
import { AGENT_CLIENT, WEB_CLIENT } from "../src/collab/identity.js";
import type { RoomConnection, RoomStatus } from "../src/collab/rooms.js";

const WORKSPACE = "6f4c8a51-2b7d-4e39-9a06-c81d3f572be4";
const DOC_UUID = "9f3c1a2b-0000-4000-8000-0123456789ab";

/** jsdom has neither, and Radix's floating surface uses both. */
class FakeResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.stubGlobal("PointerEvent", MouseEvent);
  Element.prototype.scrollIntoView = function scrollIntoView() {};
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The session id an MCP server publishes — `agent-<uuid>`, as `ub` mints it. */
const SESSION = "agent-7e8de6c1-2f44-4a90-9b31-0c5a7d2e6f83";

function reading(patch: Partial<RemotePresence>): RemotePresence {
  return {
    clientId: 1,
    name: "Claude Code",
    color: "#7b5ec7",
    kind: "agent",
    session: SESSION,
    block: 5,
    blockId: "block-5",
    ...patch,
  };
}

describe("what an avatar says when a circle cannot", () => {
  it("names the session kind, an agent's id and where it is working", () => {
    // The three things a robot glyph cannot say. The full session id, not a
    // prefix: it is the id `sync_status` answers with, and a truncation could
    // not be matched against one.
    expect(presenceLabel(reading({}))).toBe(
      `Claude Code · agent · ${SESSION} · editing block 5`,
    );
    // Each tail part drops out on its own, so the label never trails a
    // separator into a value that is not there.
    expect(presenceLabel(reading({ block: null, blockId: null }))).toBe(
      `Claude Code · agent · ${SESSION}`,
    );
    expect(presenceLabel(reading({ session: null }))).toBe(
      "Claude Code · agent · editing block 5",
    );
    expect(
      presenceLabel(
        reading({ session: null, block: null, blockId: null }),
      ),
    ).toBe("Claude Code · agent");
    expect(
      presenceLabel(
        reading({
          kind: "human",
          name: "Ben",
          session: null,
          block: null,
          blockId: null,
        }),
      ),
    ).toBe("Ben · person");
  });

  it("identifies a retained departure without describing it as editing", () => {
    const live = reading({});
    const departed = reading({ departed: true });
    expect(presenceLabel(departed)).toBe(`Claude Code · agent · ${SESSION} · left`);
    expect(samePresence([live], [departed])).toBe(false);
    expect(samePresence([departed], [live])).toBe(false);
    expect(samePresence([live], [reading({ departed: false })])).toBe(true);
  });
});

describe("the compact collaborator cluster", () => {
  function peers(count: number): RemotePresence[] {
    return Array.from({ length: count }, (_, index) =>
      reading({
        clientId: index + 1,
        name: `Peer ${index + 1}`,
        kind: index === 3 ? "agent" : "human",
        session: index === 3 ? SESSION : null,
        block: index + 1,
        blockId: `block-${index + 1}`,
      }),
    );
  }

  it("uses a live session caret for its label and activation when another connection is idle", () => {
    const idle = reading({ clientId: 10, block: null, blockId: null });
    const editing = reading({ clientId: 20 });
    const activate = vi.fn();
    const view = render(<PeerCluster presence={groupAgentPresence([idle, editing])} onActivate={activate} />);
    const control = within(view.container).getByRole<HTMLButtonElement>("button", {
      name: `Claude Code · agent · ${SESSION} · editing block 5`,
    });
    act(() => control.click());
    expect(activate).toHaveBeenCalledWith(editing);

    view.rerender(<PeerCluster presence={groupAgentPresence([idle, { ...editing, departed: true }])} onActivate={activate} />);
    expect(within(view.container).getByRole("button", {
      name: `Claude Code · agent · ${SESSION}`,
    })).toBe(control);
  });

  it("caps the circles at three and makes every remaining session operable", () => {
    const activate = vi.fn();
    const view = render(<PeerCluster presence={peers(5)} onActivate={activate} />);
    const host = view.container;
    const visible = within(host).getAllByRole<HTMLButtonElement>("button", { name: /^Peer \d+ ·/ });
    expect(visible).toHaveLength(3);
    expect(visible[0]?.getAttribute("aria-label")).toContain("Peer 1 · person");
    expect(within(visible[0]!).getByText("P").textContent).toBe("P");

    const more = within(host).getByRole<HTMLButtonElement>("button", { name: "2 more collaborators" });
    expect(more?.textContent).toBe("+2");
    expect(more?.getAttribute("aria-label")).toBe(
      "2 more collaborators",
    );
    act(() => more?.click());

    const overflow = screen.getByRole("dialog", { name: "More collaborators" });
    const rows = within(overflow).getAllByRole<HTMLButtonElement>("button", { name: /^Peer \d+\s*(agent|person)/ });
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("Peer 4");
    expect(rows[0]?.textContent).toContain("agent");
    // The decorative initial and robot badge have no accessible name.
    expect(rows[0]?.querySelector(".ub-avatar")?.textContent).toBe("P🤖");
    act(() => rows[0]?.click());
    expect(activate).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: 4, blockId: "block-4" }),
    );
    expect(screen.queryByRole("dialog", { name: "More collaborators" })).toBeNull();
  });

  it("counts a session once in overflow and keeps its focused control through connection changes", () => {
    const roster = peers(5);
    const agent = roster[3]!;
    const draw = (connections: RemotePresence[]) => groupAgentPresence(connections);
    const view = render(<PeerCluster presence={draw([
      ...roster, { ...agent, clientId: 6, departed: true },
    ])} />);
    const more = within(view.container).getByRole<HTMLButtonElement>("button", { name: "2 more collaborators" });
    act(() => more.click());
    const label = `Peer 4 · agent · ${SESSION} · editing block 4`;
    const row = screen.getByRole<HTMLButtonElement>("button", { name: /^Peer 4\s*agent$/ });
    expect(row.getAttribute("aria-description")).toBe(label);
    expect(screen.getAllByRole("button", { name: /^Peer 4\s*agent$/ })).toHaveLength(1);
    act(() => row.focus());
    view.rerender(<PeerCluster presence={draw([
      ...roster.slice(0, 3), { ...agent, clientId: 6 }, roster[4]!,
    ])} />);
    expect(screen.getByRole("button", { name: /^Peer 4\s*agent$/ })).toBe(row);
    expect(document.activeElement).toBe(row);
    view.rerender(<PeerCluster presence={draw([
      ...roster.slice(0, 3), { ...agent, clientId: 6, departed: true }, roster[4]!,
    ])} />);
    expect(screen.getByRole("button", { name: /^Peer 4\s*agent · left$/ })).toBe(row);
    expect(row.getAttribute("aria-description")).toBe(`Peer 4 · agent · ${SESSION} · left`);
    expect(document.activeElement).toBe(row);
    expect(within(view.container).getByRole("button", { name: "2 more collaborators" }).textContent).toBe("+2");
  });

  it("marks retained avatars and overflow rows as left, then restores their live display", () => {
    vi.useFakeTimers();
    const visible = reading({ departed: true });
    const overflowPeer = reading({
      clientId: 4,
      name: "Overflow Agent",
      session: "overflow-session",
      departed: true,
    });
    const sessions = [visible, ...peers(3).slice(1), overflowPeer];
    const view = render(<PeerCluster presence={sessions} />);
    const host = view.container;
    const control = within(host).getByRole<HTMLButtonElement>("button", {
      name: `Claude Code · agent · ${SESSION} · left`,
    });
    const avatar = control.querySelector<HTMLElement>(".ub-avatar");
    expect(avatar?.classList.contains("ub-avatar-departed")).toBe(true);
    // The inline live palette must not override the muted departure tokens.
    expect(avatar?.style.color).toBe("");
    expect(avatar?.style.borderColor).toBe("");
    act(() => {
      control.focus();
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByRole("tooltip").textContent).toBe("Claude Code · agent · left");
    act(() => within(host).getByRole<HTMLButtonElement>("button", {
      name: "1 more collaborator",
    }).click());
    const row = within(screen.getByRole("dialog", { name: "More collaborators" }))
      .getByRole<HTMLButtonElement>("button", {
        name: /^Overflow Agent\s*agent · left$/,
      });
    expect(row.textContent).toContain("agent · left");
    expect(row.querySelector(".ub-avatar-departed")).not.toBeNull();

    view.rerender(<PeerCluster presence={[reading({}), ...sessions.slice(1)]} />);
    const returned = within(host).getByRole<HTMLButtonElement>("button", {
      name: `Claude Code · agent · ${SESSION} · editing block 5`,
    });
    expect(returned.querySelector(".ub-avatar-departed")).toBeNull();
    expect(returned.querySelector<HTMLElement>(".ub-avatar")?.style.color)
      .toBe("rgb(123, 94, 199)");
  });

  it("leaves outside focus alone and recovers after live removal", async () => {
    const tree = (sessions: readonly RemotePresence[]) => (
      <div className="ub-status">
        <button type="button" className="ub-status-sync">
          Sync details
        </button>
        <PeerCluster presence={sessions} />
      </div>
    );
    const view = render(tree(peers(4)));
    const host = view.container;
    const draw = (sessions: readonly RemotePresence[]): void => {
      view.rerender(tree(sessions));
    };
    const more = within(host).getByRole<HTMLButtonElement>("button", { name: "1 more collaborator" });
    act(() => more?.click());
    expect(screen.queryByRole("dialog", { name: "More collaborators" })).not.toBeNull();
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    const sync = within(host).getByRole<HTMLButtonElement>("button", { name: "Sync details" });
    act(() => {
      sync?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      // Native pointer focus precedes click and Radix's outside dismissal.
      sync?.focus();
      sync?.click();
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(screen.queryByRole("dialog", { name: "More collaborators" })).toBeNull();
    expect(document.activeElement).toBe(sync);

    act(() => more?.focus());
    draw(peers(3));
    expect(document.activeElement).toBe(
      within(host).getByRole("button", { name: "Peer 1 · person · editing block 1" }),
    );

    draw(peers(4));
    const restoredMore = within(host).getByRole<HTMLButtonElement>("button", { name: "1 more collaborator" });
    act(() => restoredMore?.click());
    const nextRow = within(screen.getByRole("dialog", { name: "More collaborators" })).getByRole<HTMLButtonElement>("button", { name: /^Peer 4\s*agent$/ });
    act(() => nextRow?.focus());
    draw([peers(4)[0]!, peers(4)[2]!, peers(4)[3]!]);
    expect(document.activeElement).toBe(
      within(host).getByRole("button", { name: `Peer 4 · agent · ${SESSION} · editing block 4` }),
    );

    draw([]);
    expect(document.activeElement).toBe(within(host).getByRole("button", { name: "Sync details" }));
  });

  it("returns focus to Document actions when the final peer leaves a workspace without a hub", () => {
    const fix = roomFixture(`${WORKSPACE}/${DOC_UUID}`);
    const tree = (sessions: readonly RemotePresence[]) => (
      <section className="ub-document-pane">
        <header>
          <button type="button" aria-label="Document actions">⋯</button>
        </header>
        <StatusLine
          connection={fix.connection}
          presence={sessions}
          syncReading={{ endpoint: { url: "local", source: "document" } }}
          documentLayout
        />
      </section>
    );
    const view = render(tree(peers(1)));
    try {
      const actions = within(view.container).getByRole("button", { name: "Document actions" });
      expect(view.container.querySelector(".ub-status-sync")).toBeNull();
      act(() => within(view.container).getByRole("button", { name: "Peer 1 · person · editing block 1" }).focus());

      view.rerender(tree([]));

      expect(document.activeElement).toBe(actions);
      expect(within(view.container).queryByRole("button", { name: /^Peer 1/ })).toBeNull();
    } finally {
      view.unmount();
      fix.awareness.destroy();
      fix.ydoc.destroy();
    }
  });
});

/**
 * The shell's own wiring, both rooms of it (`App.tsx`): presence is read once
 * over `chromeRoom = doc ?? directory` and handed to the line, which renders
 * against the *document's* connection — so the strip is exercised over exactly
 * the subscription and the room switch the app gives it, not a hand-built
 * list. `onFrame` fires from a layout effect — after the commit, before the
 * passive effects that correct a stale reading — so a test sees every frame
 * exactly as it would paint.
 */
function Shell({
  doc,
  directory,
  onFrame,
}: {
  doc: RoomConnection | null;
  directory: RoomConnection | null;
  onFrame?: () => void;
}): ReactElement | null {
  const chromeRoom = doc ?? directory;
  const presence = usePresence(chromeRoom);
  useLayoutEffect(() => {
    onFrame?.();
  });
  return doc === null ? null : (
    <StatusLine connection={doc} presence={presence} />
  );
}

/** A connected room, as `useRoom` would hand it to the shell. */
function roomFixture(room: string): {
  connection: RoomConnection;
  ydoc: Y.Doc;
  awareness: Awareness;
} {
  const ydoc = new Y.Doc();
  const awareness = new Awareness(ydoc);
  const status: RoomStatus = {
    connected: true,
    synced: true,
    hasReceivedServerState: true,
    writable: true,
    storeRefused: false,
    unsyncedChanges: 0,
    hasAnswered: true,
    protocolMismatch: null,
    authFailed: false,
    tokenMissing: false,
  };
  const connection = {
    room,
    ydoc,
    provider: { awareness },
    status,
    onStatusChange: (listener: (next: RoomStatus) => void) => {
      listener(status);
      return () => {};
    },
  } as unknown as RoomConnection;
  return { connection, ydoc, awareness };
}

/** A remote session already in the room: one state, applied as an update. */
function join(awareness: Awareness, state: Record<string, unknown>): void {
  const peerDoc = new Y.Doc();
  const peer = new Awareness(peerDoc);
  peer.setLocalState(state);
  applyAwarenessUpdate(
    awareness,
    encodeAwarenessUpdate(peer, [peerDoc.clientID]),
    "test",
  );
}

describe("the strip follows a marker that arrives late", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("redraws the circle and its hover when a session says what it is", () => {
    vi.useFakeTimers();

    const { connection, ydoc, awareness } = roomFixture(
      `${WORKSPACE}/${DOC_UUID}`,
    );
    initDoc(ydoc, { uuid: DOC_UUID, title: "Presence" });
    appendBlock(ydoc, { type: "paragraph", text: "first block" });

    // A real remote session, so a second publish arrives as an update to a
    // state already in the map rather than as a new one.
    const peerDoc = new Y.Doc();
    const peer = new Awareness(peerDoc);
    const publish = (state: Record<string, unknown>): void => {
      peer.setLocalState(state);
      act(() =>
        applyAwarenessUpdate(
          awareness,
          encodeAwarenessUpdate(peer, [peerDoc.clientID]),
          "test",
        ),
      );
    };
    const control = (): HTMLElement | null =>
      within(host).queryByRole("button", { name: /^(Claude Code|Ben) ·/ });
    const avatar = (): HTMLElement | null =>
      // The decorative avatar's colour and glyph are separate styling contracts.
      control()?.querySelector<HTMLElement>(".ub-avatar") ?? null;

    // The ordinary first instant: a `user` and no claim about what it is. Under
    // the absence test this read as an agent; it is a person until it says so.
    publish({ user: { name: "Claude Code", color: "#7b5ec7" } });
    const view = render(<Shell doc={connection} directory={null} />);
    const host = view.container;
    act(() => void vi.advanceTimersByTime(5_000));
    expect(avatar()?.textContent).toBe("C");
    expect(control()?.getAttribute("aria-label")).toBe("Claude Code · person");

    // The marker alone, with no session id yet: the circle, its ring, its
    // hover text and its accessible name follow the `kind` comparison.
    publish({ user: { name: "Claude Code", color: "#7b5ec7" }, client: AGENT_CLIENT });
    expect(avatar()?.textContent).toBe("C🤖");
    expect(avatar()?.style.borderColor).toBe("rgb(123, 94, 199)");
    expect(control()?.getAttribute("aria-label")).toBe("Claude Code · agent");
    // Then the session id, with the marker unchanged. Two updates rather than
    // one because `sameSession` compares the two new fields independently: a
    // single publish flipping both is still caught when only one comparison
    // survives, so it would prove neither.
    publish({
      user: { name: "Claude Code", color: "#7b5ec7" },
      client: AGENT_CLIENT,
      session: SESSION,
    });
    expect(control()?.getAttribute("aria-label")).toBe(
      `Claude Code · agent · ${SESSION}`,
    );

    // And a browser tab stays a person, whatever else moves.
    publish({ user: { name: "Ben", color: "#0c853d" }, client: WEB_CLIENT });
    expect(avatar()?.textContent).toBe("B");
  });
});

describe("the strip's first frame after a document opens", () => {
  it("is empty until the document's own reading lands, never the directory's roster", () => {
    // The directory room every session in the workspace publishes into, and the
    // document only Zoe is reading. If the reading made in the directory's room
    // ever reaches the document's strip, three strangers appear in it.
    const directory = roomFixture(`${WORKSPACE}/_directory`);
    join(directory.awareness, { user: { name: "Alice", color: "#0c853d" } });
    join(directory.awareness, { user: { name: "Bob", color: "#0675c9" } });
    join(directory.awareness, { user: { name: "Cleo", color: "#cb26b4" } });

    const doc = roomFixture(`${WORKSPACE}/${DOC_UUID}`);
    initDoc(doc.ydoc, { uuid: DOC_UUID, title: "Presence" });
    join(doc.awareness, { user: { name: "Zoe", color: "#e30c4e" } });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const frames: string[][] = [];
    const onFrame = (): void => {
      frames.push(
        Array.from(
          within(host).queryAllByRole("button", { name: /^.+ · (person|agent)( ·|$)/ }),
          (control) => control.getAttribute("aria-label") ?? "",
        ),
      );
    };
    // The first screen of a session: no document open, the shell reading over
    // the directory. Then a document opens — the commit that first mounts the
    // strip is the one where the stored reading still belongs to the
    // directory, and it must paint as nobody rather than as everybody.
    const view = render(<Shell doc={null} directory={directory.connection} onFrame={onFrame} />, { container: host });
    view.rerender(
      <Shell
        doc={doc.connection}
        directory={directory.connection}
        onFrame={onFrame}
      />,
    );
    expect(frames).toEqual([[], [], [], ["Zoe · person"]]);
  });
});
