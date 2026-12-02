import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  dispatchExtensionConnectHandoff,
  EXTENSION_CONNECT_ACK_TYPE,
  EXTENSION_CONNECT_EVENT_NAME,
  EXTENSION_CONNECT_MESSAGE_TYPE,
  formatExtensionTokenLastUsed,
  isExtensionConnectAckEvent,
} from "@/lib/extension-connect-handoff";
import { ExtensionConnectionCard } from "@/components/profile/ExtensionConnectionCard";

test("Slice 6: dispatchExtensionConnectHandoff sends origin-scoped postMessage (never '*') and CustomEvent", () => {
  const posted: Array<{ message: unknown; targetOrigin: string }> = [];
  const events: Array<{ type: string; detail: unknown }> = [];

  const mockWindow = {
    location: { origin: "https://flowfru.app" },
    postMessage(message: unknown, targetOrigin: string) {
      posted.push({ message, targetOrigin });
    },
    dispatchEvent(event: Event) {
      events.push({
        type: event.type,
        detail: (event as CustomEvent).detail,
      });
      return true;
    },
  };

  dispatchExtensionConnectHandoff(mockWindow, {
    token: "ffru_ext_" + "a".repeat(64),
    tokenPrefix: "ffru_ext_aaaaaaaa",
    label: "Work Chrome",
  });

  assert.equal(posted.length, 1);
  assert.equal(posted[0].targetOrigin, "https://flowfru.app");
  assert.notEqual(posted[0].targetOrigin, "*");
  assert.deepEqual(posted[0].message, {
    type: EXTENSION_CONNECT_MESSAGE_TYPE,
    version: 1,
    token: "ffru_ext_" + "a".repeat(64),
    appBaseUrl: "https://flowfru.app",
    tokenPrefix: "ffru_ext_aaaaaaaa",
    label: "Work Chrome",
  });

  assert.equal(events.length, 1);
  assert.equal(events[0].type, EXTENSION_CONNECT_EVENT_NAME);
  assert.deepEqual(events[0].detail, {
    version: 1,
    token: "ffru_ext_" + "a".repeat(64),
    appBaseUrl: "https://flowfru.app",
    tokenPrefix: "ffru_ext_aaaaaaaa",
    label: "Work Chrome",
  });
});

test("Slice 6: isExtensionConnectAckEvent accepts same-origin ACK and rejects cross-origin messages", () => {
  assert.equal(
    isExtensionConnectAckEvent(
      {
        origin: "https://flowfru.app",
        data: { type: EXTENSION_CONNECT_ACK_TYPE, connected: true },
      },
      "https://flowfru.app"
    ),
    true
  );
  assert.equal(
    isExtensionConnectAckEvent(
      {
        origin: "https://evil.example.com",
        data: { type: EXTENSION_CONNECT_ACK_TYPE, connected: true },
      },
      "https://flowfru.app"
    ),
    false
  );
  assert.equal(formatExtensionTokenLastUsed(null), "Never used");
});

test("Slice 6: ExtensionConnectionCard renders Connect Extension CTA, active token list, last-used status, and Revoke action", () => {
  const html = renderToStaticMarkup(
    React.createElement(ExtensionConnectionCard, {
      initialTokens: [
        {
          id: "tok-1",
          label: "Work Chrome",
          tokenPrefix: "ffru_ext_12345678",
          lastUsedAt: "2026-12-01T15:30:00.000Z",
          revokedAt: null,
          createdAt: "2026-12-01T10:00:00.000Z",
        },
        {
          id: "tok-2",
          label: "Old Laptop",
          tokenPrefix: "ffru_ext_deadbeef",
          lastUsedAt: null,
          revokedAt: "2026-12-01T14:00:00.000Z",
          createdAt: "2026-11-20T10:00:00.000Z",
        },
      ],
    })
  );

  assert.match(html, /Browser Extension/);
  assert.match(html, /Connect Extension/);
  assert.match(html, /Work Chrome/);
  assert.match(html, /ffru_ext_12345678/);
  assert.match(html, /Revoke/);
  assert.match(html, /Active/);
  assert.match(html, /Revoked/);
});
