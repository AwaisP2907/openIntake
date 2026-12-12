// The code for every shared OpenIntake shortcut's "Run Script" action
// (Scriptable › Run Script › JavaScript code, Input Type: Text).
// The first time it runs on a new phone it downloads OpenIntake by itself,
// so people who add a shared shortcut only need the free Scriptable app.
let app
try { app = importModule('openintake-app') } catch (e) {
  const r = new Request('https://raw.githubusercontent.com/AwaisP2907/openIntake/main/scriptable/Install%20OpenIntake.js')
  await new (Object.getPrototypeOf(async () => {}).constructor)(await r.loadString())()
  app = importModule('openintake-app')
}
await app.run()
