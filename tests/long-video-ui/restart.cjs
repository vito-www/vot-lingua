const { spawn } = require("node:child_process"), fs = require("node:fs"), path = require("node:path");
const dir = path.join(process.cwd(), ".smoke");
const bin = process.env.CHROME_BIN || path.join(process.env.ProgramFiles || "", "Google", "Chrome", "Application", "chrome.exe");
const folder = fs.mkdtempSync(path.join(dir, "long-check-"));
const source = fs.readFileSync(path.join(dir, "resume", "resume.js"), "utf8");
async function runPhase(phase) {
  const chrome = spawn(bin, ["--headless=new", "--disable-background-networking", "--disable-sync", "--no-default-browser-check",
    "--no-first-run", "--enable-unsafe-extension-debugging", "--disable-component-update", "--host-resolver-rules=MAP * ~NOTFOUND",
    "--remote-debugging-pipe", "--user-data-dir=" + folder, "about:blank"],
    { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"], windowsHide: true });
  const exit = new Promise(resolve => chrome.once("exit", resolve));
  const timer = setTimeout(() => { chrome.kill(); process.exit(1); }, 70000);
  let partial = "", id = 1;
  const jobs = new Map();
  chrome.stdio[4].setEncoding("utf8");
  chrome.stdio[4].on("data", data => {
    partial += data;
    const msgs = partial.split("\0");
    partial = msgs.pop();
    for (const msg of msgs) {
      const v = JSON.parse(msg);
      if (jobs.has(v.id)) { jobs.get(v.id)(v); jobs.delete(v.id); }
      if (v.method === "Page.javascriptDialogOpening") {
        const accept = v.params.type === "confirm" && v.params.message.startsWith("VOT");
        cmd("Page.handleJavaScriptDialog",{accept},v.sessionId);
      }
      if (v.method === "Fetch.requestPaused") {
        const html = "<!doctype html><meta charset=utf-8><body style='background:black'>";
        cmd("Fetch.fulfillRequest", {requestId:v.params.requestId, responseCode:200,
          responseHeaders:[{name:"Content-Type",value:"text/html"}], body:Buffer.from(html).toString("base64")},v.sessionId);
      }
    }
  });
  async function cmd(method, params = {}, sessionId) {
    const n = id++;
    const v = await new Promise(resolve => {
      jobs.set(n,resolve);
      chrome.stdio[3].write(JSON.stringify({id:n,method,params,sessionId}) + "\0");
    });
    if (v.error) throw Error(JSON.stringify(v.error));
    return v.result;
  }
  try {
    const id = await cmd("Extensions.loadUnpacked", {path: path.resolve("dist-ext/chrome")});

    const {targetId} = await cmd("Target.createTarget",{url:"about:blank"});
    const {sessionId} = await cmd("Target.attachToTarget",{targetId,flatten:true});
    const run = (method,params) => cmd(method,params,sessionId);
    async function js(expression) {
      const r = await run("Runtime.evaluate",{expression,returnByValue:true,userGesture:true,awaitPromise:true});
      if(r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    }
    await run("Page.enable");
    await run("Fetch.enable",{patterns:[{urlPattern:"https://*"}]});
    await run("Emulation.setDeviceMetricsOverride",{width:1200,height:800,deviceScaleFactor:1,mobile:false});
    await run("Page.navigate",{url:"https://www.youtube.com/watch?v=fixture"});
    await new Promise(r=>setTimeout(r,200));

    const worker = (await cmd("Target.getTargets")).targetInfos.find(t =>
      t.type === "service_worker" && t.url.startsWith("chrome-extension://" + id.id + "/"));
    if (!worker) throw Error("No isolated extension worker");
    const sw = await cmd("Target.attachToTarget", { targetId: worker.targetId, flatten: true });
    const inWorker = async expression => {
      const result = await cmd("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sw.sessionId);
      if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || "worker");
      return result.result.value;
    };
    await js(source + "\n;void 0");
    const generator = await js("audioFixture()");
    await inWorker("const silence = (" + generator + "); globalThis.fetch = " + await js("fetch.toString()") + "; void 0");
    const probe = await js("new Promise(async resolve=>{const a = new Audio(); a.oncanplay=()=>resolve(a.duration); a.onerror=()=>resolve(a.error?.message); a.src=URL.createObjectURL(await (await fetch('probe',{credentials:'omit',redirect:'error',cache:'no-store'})).blob());})");
    if (probe !== 7200) throw Error("Broken fixture MP3");
    if (phase === 1) await run("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    const result = await js("runPhase(" + phase + ")").catch(async e=>{console.error(await js("inspectUI()"));throw e;});
    if (phase === 2) await inWorker("(" + await js("mutateFixture()") + ")()");
    console.log("PASS phase", phase, result.length, result);
  } finally {
    cmd("Browser.close").catch(()=>{});
    await exit;
    clearTimeout(timer);
  }
}
(async () => {for (const n of [1,2,3]) await runPhase(n);})().catch(err=>{console.error(err.stack);process.exitCode=1;});