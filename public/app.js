const $ = (id) => document.getElementById(id);

// The incident ID lives in the URL hash, so reloading or sharing the link resumes it.
if (!location.hash) history.replaceState(null, "", `#${crypto.randomUUID()}`);
const incidentId = location.hash.slice(1);

let socket;
let pending = null;
let report = { markdown: "" };

function addMessage(role, content) {
  const el = document.createElement("div");
  el.className = `msg ${role}`;
  el.textContent = content;
  $("messages").append(el);
  $("messages").scrollTop = $("messages").scrollHeight;
  return el;
}

function renderState(state) {
  report = state.report;
  $("title").textContent = state.title || "Untitled incident";
  $("severity").textContent = state.severity;
  $("timeline").replaceChildren(
    ...state.timeline.map((e) => {
      const li = document.createElement("li");
      li.textContent = e.time ? `${e.time}: ${e.description}` : e.description;
      return li;
    })
  );
  $("step").textContent = report.step;
  $("report").textContent = report.markdown;
  $("generate").disabled = ["drafting", "awaiting_approval", "publishing"].includes(report.status);
  $("approve").hidden = $("reject").hidden = report.status !== "awaiting_approval";
  $("copy").hidden = !report.markdown;
}

function connect() {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  socket = new WebSocket(`${scheme}://${location.host}/agents/incident-agent/${encodeURIComponent(incidentId)}`);
  socket.onopen = () => ($("status").textContent = "Connected");
  socket.onclose = () => {
    $("status").textContent = "Reconnecting";
    setTimeout(connect, 1500);
  };
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.type === "cf_agent_state") renderState(message.state);
    else if (message.type === "history") {
      pending = null;
      $("messages").replaceChildren();
      for (const m of message.messages) addMessage(m.role, m.content);
    } else if (message.type === "user") addMessage("user", message.content);
    else if (message.type === "token") {
      pending ??= addMessage("assistant", "");
      pending.textContent += message.text;
      $("messages").scrollTop = $("messages").scrollHeight;
    } else if (message.type === "reply_end") pending = null;
    else if (message.type === "error") $("error").textContent = message.message;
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
$("approve").onclick = () => send({ type: "approve" });
$("reject").onclick = () => send({ type: "reject" });
$("reset").onclick = () => confirm("Clear this incident's memory?") && send({ type: "reset" });
$("new").onclick = () => (location.hash = crypto.randomUUID());
$("copy").onclick = () => navigator.clipboard.writeText(report.markdown);
window.onhashchange = () => location.reload();

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Recognition) {
  const recognition = new Recognition();
  recognition.onresult = (e) => ($("input").value = `${$("input").value} ${e.results[0][0].transcript}`.trim());
  recognition.onerror = (e) => ($("error").textContent = `Voice input failed: ${e.error}`);
  recognition.onend = () => ($("mic").textContent = "Speak");
  $("mic").hidden = false;
  $("mic").onclick = () => {
    $("mic").textContent = "Listening";
    recognition.start();
  };
}

connect();
