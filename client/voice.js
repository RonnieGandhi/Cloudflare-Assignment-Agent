import { VoiceClient } from "agents/voice/client";

/**
 * Dictates into the message box. Each session gets its own client, and losing the connection ends
 * the session: the client would otherwise reconnect and undo the server's time limit.
 */
export function createDictation(incidentId, { onText, onInterim, onActive, onError }) {
  let session = null;

  function stop() {
    const client = session;
    if (!client) return;
    session = null;
    client.endCall();
    client.disconnect();
    onInterim("");
    onActive(false);
  }

  function start() {
    const client = new VoiceClient({ agent: "dictation-agent", name: incidentId });
    const current = () => session === client;
    let connected = false;
    let seen = 0;
    client.addEventListener("transcriptchange", (messages) => {
      if (!current()) return;
      for (const message of messages.slice(seen)) onText(message.text);
      seen = messages.length;
    });
    client.addEventListener("interimtranscript", (text) => current() && onInterim(text ?? ""));
    client.addEventListener("error", (error) => {
      if (!error || !current()) return;
      stop();
      onError(error);
    });
    client.addEventListener("connectionchange", (up) => {
      if (!current()) return;
      if (up && !connected) {
        connected = true;
        client.startCall().catch((error) => {
          stop();
          onError(error.message);
        });
      } else if (!up && connected) stop();
    });
    session = client;
    onActive(true);
    client.connect();
  }

  return { toggle: () => (session ? stop() : start()) };
}
