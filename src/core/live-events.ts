type Handlers = { onChanged: () => void; onNotification: () => void };

/**
 * Listen for server push events. All tabs share one connection through a
 * SharedWorker; where that is unavailable, each tab opens its own stream.
 */
export function subscribeLiveEvents({ onChanged, onNotification }: Handlers): () => void {
  if (typeof SharedWorker !== "undefined") {
    try {
      const worker = new SharedWorker(new URL("./events-worker.ts", import.meta.url), {
        type: "module",
        name: "life-os-events",
      });
      const port = worker.port;
      port.onmessage = (event) => {
        if (event.data === "changed") onChanged();
        else if (event.data === "notification") onNotification();
      };
      port.start();
      port.postMessage("reconnect");
      const close = () => port.postMessage("close");
      window.addEventListener("pagehide", close);
      return () => {
        window.removeEventListener("pagehide", close);
        close();
        port.close();
      };
    } catch {
      // fall through to a direct stream
    }
  }
  const source = new EventSource("/api/events");
  source.onmessage = onChanged;
  source.addEventListener("notification", onNotification);
  return () => source.close();
}
