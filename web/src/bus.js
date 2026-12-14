// Messages between the projector page (index.html) and the control window (control.html).
//
// Two transports, chosen automatically:
//   - relay in launch.py (Server-Sent Events + POST): works between two separate browser
//     processes, which is how launch.py opens the projector (fullscreen) and control windows;
//   - BroadcastChannel: fallback when both pages are open in the same browser (e.g. served
//     with `python -m http.server`).
//
//   Bus.connect("projector")           role of this page: "projector" | "control"
//   Bus.on("addShape", (data) => ...)  handle a message type from the other side
//   Bus.send("state", {...})           send to the other side
const Bus = (() => {
  let role = null;
  let other = null;
  let mode = null; // "relay" | "broadcast"
  let channel = null;
  const handlers = {};

  function dispatch(msg) {
    if (!msg || msg.from === role) return;
    (handlers[msg.type] || []).forEach((fn) => fn(msg.data));
  }

  async function connect(myRole) {
    role = myRole;
    other = role === "projector" ? "control" : "projector";
    try {
      const r = await fetch("api/ping", { cache: "no-store" });
      if (!r.ok) throw new Error(r.status);
      const es = new EventSource(`api/events?role=${role}`);
      es.onmessage = (e) => dispatch(JSON.parse(e.data));
      mode = "relay";
    } catch {
      channel = new BroadcastChannel("projection-mapping");
      channel.onmessage = (e) => dispatch(e.data);
      mode = "broadcast";
    }
    console.log(`[bus] ${role} connected via ${mode}`);
  }

  function send(type, data) {
    const msg = { from: role, to: other, type, data };
    if (mode === "relay") {
      fetch("api/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(msg) })
        .catch(() => {});
    } else if (mode === "broadcast") {
      channel.postMessage(msg);
    }
  }

  function on(type, fn) {
    (handlers[type] = handlers[type] || []).push(fn);
  }

  return { connect, send, on, get mode() { return mode; } };
})();
