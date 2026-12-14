// The USB camera (CONFIG.camera), shared by the startup calibration and the smart pen.
// It is opened while at least one of them needs it and closed when none does.
//   const video = await UsbCamera.acquire("pen");   // <video> showing the camera
//   UsbCamera.release("pen");
const UsbCamera = (() => {
  let stream = null;
  let video = null;
  let opening = null;
  const users = new Set();

  async function open() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Camera API unavailable (open the page via http://localhost, not file://)");
    }
    const base = { width: { ideal: CONFIG.camera.width }, height: { ideal: CONFIG.camera.height } };
    const want = CONFIG.camera.labelContains.toLowerCase();
    const listCameras = async () =>
      (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");

    if (!want) {
      stream = await navigator.mediaDevices.getUserMedia({ video: base, audio: false });
    } else {
      // Camera names are hidden until camera permission has been granted once. Only in that
      // case open the default camera for a moment to get permission, then close it.
      let cams = await listCameras();
      if (!cams.some((d) => d.label)) {
        console.log("[camera] no camera permission yet – opening default camera once to ask");
        const probe = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        probe.getTracks().forEach((t) => t.stop());
        cams = await listCameras();
      }
      console.log("[camera] cameras:", cams.map((d) => d.label));
      const match = cams.find((d) => d.label.toLowerCase().includes(want));
      if (!match) {
        // Never fall back to another camera (e.g. the laptop's): it can't see the projection.
        throw new Error(
          `USB camera "${CONFIG.camera.labelContains}" not found. Connected: ${cams.map((d) => d.label).join(", ") || "none"}`
        );
      }
      stream = await navigator.mediaDevices.getUserMedia({
        video: { ...base, deviceId: { exact: match.deviceId } },
        audio: false,
      });
    }
    const track = stream.getVideoTracks()[0];
    const s = track.getSettings();
    console.log(`[camera] using camera "${track.label}" ${s.width}x${s.height}`);
    const v = document.getElementById("camera");
    v.srcObject = stream;
    await v.play();
    video = v;
  }

  /** Opens the camera if needed; resolves to the <video>. Throws if the camera is missing. */
  async function acquire(who) {
    users.add(who);
    try {
      if (!video) {
        opening = opening || open().finally(() => (opening = null));
        await opening;
      }
      return video;
    } catch (err) {
      users.delete(who);
      throw err;
    }
  }

  function release(who) {
    users.delete(who);
    if (users.size || opening) return;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (video) video.srcObject = null;
    stream = null;
    video = null;
  }

  return { acquire, release, get video() { return video; } };
})();
