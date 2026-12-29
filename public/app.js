const $ = (id) => document.getElementById(id);

// The incident ID lives in the URL hash, so reloading or sharing the link resumes it.
if (!location.hash) history.replaceState(null, "", `#${crypto.randomUUID()}`);
const incidentId = location.hash.slice(1);
// Present on shared links: the server treats the connection as read-only.
const viewToken = new URLSearchParams(location.search).get("view");
document.body.classList.toggle("readonly", !!viewToken);

let socket;
let pending = null;
let state = null;

// All model and user text is rendered with textContent, never as HTML.
function el(tag, text, props = {}) {
  const node = Object.assign(document.createElement(tag), props);
  if (text) node.textContent = text;
  return node;
}

function addMessage(role, content) {
  const node = el("div", content, { className: `msg ${role}` });
  $("messages").append(node);
  $("messages").scrollTop = $("messages").scrollHeight;
  return node;
}

function renderState(next) {
  state = next;
  const { report, timeline, sources } = state;
  $("title").textContent = state.title || "Untitled incident";
  $("severity").textContent = state.severity;
  $("resolution").textContent = state.status;
  $("resolve").textContent = state.status === "open" ? "Mark resolved" : "Reopen";
  $("timeline").replaceChildren(
    ...timeline.map((event) => {
      const item = el("li", event.time ? `${event.time}: ${event.description}` : event.description);
      const remove = el("button", "×", { title: "Remove this event", ariaLabel: "Remove event" });
      remove.onclick = () => send({ type: "remove_event", id: event.id });
      item.append(remove);
      return item;
    })
  );
  $("sources").replaceChildren(...sources.map((s) => el("li", `${s.title} (${Math.round(s.score * 100)}% match)`)));
  $("step").textContent = report.revision ? `${report.step} (revision ${report.revision})` : report.step;
  $("warnings").replaceChildren(...report.warnings.map((w) => el("li", w)));
  $("report").textContent = report.markdown;
  $("generate").disabled = ["drafting", "awaiting_approval", "publishing"].includes(report.status);
  $("review").hidden = report.status !== "awaiting_approval";
  $("copy").hidden = $("download").hidden = !report.markdown;
}

let refreshTimer = null;
// Throttled, not debounced: a steady stream of updates must not postpone the refresh.
function refreshIncidents() {
  if (viewToken) return;
  refreshTimer ??= setTimeout(async () => {
    refreshTimer = null;
    const response = await fetch("/api/incidents");
    if (response.status === 401) return $("login").open || $("login").showModal();
    if (!response.ok) return;
    $("incidents").replaceChildren(
      ...(await response.json()).map((incident) => {
        const link = el("a", incident.title || "Untitled incident", { href: `#${incident.id}` });
        link.append(el("small", `${incident.severity} · ${incident.status}`));
        if (incident.id === incidentId) link.setAttribute("aria-current", "page");
        const item = el("li");
        item.append(link);
        return item;
      })
    );
  }, 250);
}

const handlers = {
  cf_agent_state: (m) => {
    renderState(m.state);
    refreshIncidents();
  },
  history: (m) => {
    pending = null;
    $("messages").replaceChildren();
    for (const message of m.messages) addMessage(message.role, message.content);
  },
  user: (m) => {
    addMessage("user", m.content);
    $("thinking").hidden = false;
  },
  assistant: (m) => addMessage("assistant", m.content),
  token: (m) => {
    $("thinking").hidden = true;
    pending ??= addMessage("assistant", "");
    pending.textContent += m.text;
    $("messages").scrollTop = $("messages").scrollHeight;
  },
  reply_end: () => {
    pending = null;
    $("thinking").hidden = true;
    refreshIncidents();
  },
  error: (m) => {
    $("thinking").hidden = true;
    $("error").textContent = m.message;
  }
};

function connect() {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  const query = viewToken ? `?view=${encodeURIComponent(viewToken)}` : "";
  socket = new WebSocket(`${scheme}://${location.host}/agents/incident-agent/${encodeURIComponent(incidentId)}${query}`);
  socket.onopen = () => {
    $("status").textContent = viewToken ? "Watching (read-only)" : "Connected";
    refreshIncidents();
  };
  socket.onclose = () => {
    $("status").textContent = "Reconnecting";
    $("thinking").hidden = true;
    refreshIncidents(); // Shows the sign-in dialog if the cookie is missing or expired.
    setTimeout(connect, 2000);
  };
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    handlers[message.type]?.(message);
  };
}

function send(payload) {
  $("error").textContent = "";
  if (socket.readyState !== WebSocket.OPEN) {
    $("error").textContent = "Not connected yet.";
    return false;
  }
  socket.send(JSON.stringify(payload));
  return true;
}

$("form").onsubmit = (event) => {
  event.preventDefault();
  const text = $("input").value.trim();
  if (text && send({ type: "chat", text })) $("input").value = "";
};
$("input").onkeydown = (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $("form").requestSubmit();
  }
};
$("generate").onclick = () => send({ type: "postmortem" });
$("approve").onclick = () => send({ type: "review", decision: "approve" });
$("reject").onclick = () => send({ type: "review", decision: "reject" });
$("revise").onclick = () => {
  const feedback = $("feedback").value.trim();
  if (!feedback) return ($("error").textContent = "Say what should change.");
  if (send({ type: "review", decision: "revise", feedback })) $("feedback").value = "";
};
$("resolve").onclick = () => send({ type: "set_status", status: state?.status === "open" ? "resolved" : "open" });
$("reset").onclick = () => confirm("Delete this incident's memory?") && send({ type: "reset" });
$("new").onclick = () => (location.hash = crypto.randomUUID());
$("share").onclick = async () => {
  $("error").textContent = "";
  const response = await fetch(`/api/incidents/${encodeURIComponent(incidentId)}/share`, { method: "POST" });
  if (!response.ok) return ($("error").textContent = await response.text());
  const link = new URL((await response.json()).path, location.origin).href;
  $("notice").textContent = `Read-only for 24 hours: ${link}`;
  navigator.clipboard?.writeText(link).catch(() => {});
};
$("copy").onclick = () => navigator.clipboard.writeText(state.report.markdown);
$("download").onclick = () => {
  const url = URL.createObjectURL(new Blob([state.report.markdown], { type: "text/markdown" }));
  el("a", "", { href: url, download: "postmortem.md" }).click();
  URL.revokeObjectURL(url);
};
$("login-form").onsubmit = async (event) => {
  event.preventDefault();
  const response = await fetch("/api/login", { method: "POST", body: JSON.stringify({ key: $("key").value }) });
  if (!response.ok) return ($("login-error").textContent = "Wrong access key.");
  location.reload();
};
window.onhashchange = () => location.reload();

let dictation;
$("mic").hidden = !navigator.mediaDevices?.getUserMedia || !!viewToken;
$("mic").onclick = async () => {
  $("error").textContent = "";
  try {
    // Loaded on first use: most sessions never need the voice client.
    dictation ??= (await import("/voice.js")).createDictation(incidentId, {
      onText: (text) => ($("input").value = `${$("input").value} ${text}`.trim()),
      onInterim: (text) => ($("notice").textContent = text),
      onActive: (active) => ($("mic").textContent = active ? "Stop" : "Speak"),
      onError: (error) => ($("error").textContent = `Voice input failed: ${error}`)
    });
    dictation.toggle();
  } catch (error) {
    $("error").textContent = `Voice input failed: ${error.message}`;
  }
};

connect();
