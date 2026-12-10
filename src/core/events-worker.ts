/// <reference lib="webworker" />
// One EventSource for every open tab. Browsers allow only 6 connections per
// host over HTTP/1.1, so a stream per tab starves page loads once a few tabs are open.

type Kind = "changed" | "notification";

const scope = self as unknown as SharedWorkerGlobalScope;
const ports = new Set<MessagePort>();
let source: EventSource | null = null;

function broadcast(kind: Kind) {
  for (const port of ports) port.postMessage(kind);
}

function ensureSource() {
  if (source && source.readyState !== EventSource.CLOSED) return;
  source = new EventSource("/api/events");
  source.onmessage = () => broadcast("changed");
  source.addEventListener("notification", () => broadcast("notification"));
}

function closeIfIdle() {
  if (ports.size || !source) return;
  source.close();
  source = null;
}

scope.onconnect = (event) => {
  const port = event.ports[0];
  ports.add(port);
  port.onmessage = (msg) => {
    if (msg.data === "close") {
      ports.delete(port);
      closeIfIdle();
    } else if (msg.data === "reconnect") {
      // A tab just signed in: drop a stream opened under an old or missing session.
      source?.close();
      source = null;
      ensureSource();
    }
  };
  port.start();
  ensureSource();
};
