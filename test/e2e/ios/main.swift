// A tiny stand-in for the Scriptable app, for the iOS simulator. It gives
// test/e2e/shim.js its `host`: Apple's JavaScript engine (JavaScriptCore), real
// files and a real WKWebView, which is what Scriptable is built on too.
// Built and run by test/e2e/ios/run.sh; prints the journey's results.
import JavaScriptCore
import UIKit
import WebKit

typealias Done = (_ error: String?, _ value: Any?) -> Void

final class Host: UIViewController, WKNavigationDelegate, WKScriptMessageHandler {
  let fm = FileManager.default
  let repo = Bundle.main.bundlePath + "/repo"
  let docs = NSHomeDirectory() + "/Documents/Scriptable"
  let shots = NSHomeDirectory() + "/Documents/shots"
  var contexts: [JSContext] = []
  var web: WKWebView?
  var loaded: Done?
  var waiting: [Int: Done] = [:]
  var nextId = 0
  var presented: Done?
  var offline = false

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    if contexts.isEmpty { start() }
  }

  func finish(_ code: Int32) { print("JOURNEY EXIT \(code)"); fflush(stdout); exit(code) }

  func source(_ path: String) -> String { try! String(contentsOfFile: repo + "/" + path, encoding: .utf8) }

  // JS callbacks are (error, value); calling one also runs pending promises.
  func callback(_ cb: JSValue) -> Done {
    return { error, value in
      DispatchQueue.main.async { cb.call(withArguments: [error ?? NSNull(), value ?? NSNull()]) }
    }
  }

  func newContext() -> JSContext {
    let c = JSContext()!
    c.exceptionHandler = { [weak self] _, e in
      print("  FAIL JavaScript exception: \(e!) \(e!.objectForKeyedSubscript("stack")!)")
      self?.finish(1)
    }
    contexts.append(c)
    return c
  }

  func tried(_ f: () throws -> Void) -> Bool { do { try f(); return true } catch { return false } }

  func makeHost(_ c: JSContext) -> JSValue {
    let h = JSValue(newObjectIn: c)!
    func set(_ name: String, _ block: Any) { h.setObject(block, forKeyedSubscript: name as NSString) }
    let docsB: @convention(block) () -> String = { self.docs }
    set("docs", docsB)
    let exists: @convention(block) (String) -> Bool = { self.fm.fileExists(atPath: $0) }
    set("exists", exists)
    let read: @convention(block) (String) -> Any = { (try? String(contentsOfFile: $0, encoding: .utf8)) ?? NSNull() }
    set("read", read)
    let write: @convention(block) (String, String) -> Bool = { p, s in self.tried { try s.write(toFile: p, atomically: true, encoding: .utf8) } }
    set("write", write)
    let mkdir: @convention(block) (String) -> Bool = { p in self.tried { try self.fm.createDirectory(atPath: p, withIntermediateDirectories: true) } }
    set("mkdir", mkdir)
    let remove: @convention(block) (String) -> Bool = { p in self.tried { try self.fm.removeItem(atPath: p) } }
    set("remove", remove)
    let move: @convention(block) (String, String) -> Bool = { a, b in self.tried { try self.fm.moveItem(atPath: a, toPath: b) } }
    set("move", move)
    let copy: @convention(block) (String, String) -> Bool = { a, b in self.tried { try self.fm.copyItem(atPath: a, toPath: b) } }
    set("copy", copy)
    let list: @convention(block) (String) -> String = { p in
      let names = (try? self.fm.contentsOfDirectory(atPath: p)) ?? []
      return String(data: try! JSONSerialization.data(withJSONObject: names), encoding: .utf8)!
    }
    set("list", list)
    let fetch: @convention(block) (String, JSValue) -> Void = { url, cb in
      if self.offline { return self.callback(cb)("The Internet connection appears to be offline.", nil) }
      // The copy of the repository inside the app stands in for GitHub.
      let raw = "https://raw.githubusercontent.com/AwaisP2907/openIntake/main/"
      let bare = url.components(separatedBy: "?")[0]
      let path = bare.hasPrefix(raw) ? String(bare.dropFirst(raw.count)).removingPercentEncoding! : "missing"
      let body = try? String(contentsOfFile: self.repo + "/" + path, encoding: .utf8)
      let r: [String: Any] = ["status": body == nil ? 404 : 200, "body": body ?? "404: Not Found"]
      self.callback(cb)(nil, String(data: try! JSONSerialization.data(withJSONObject: r), encoding: .utf8)!)
    }
    set("fetch", fetch)
    let webLoad: @convention(block) (String, JSValue) -> Void = { html, cb in
      let conf = WKWebViewConfiguration()
      conf.userContentController.add(self, name: "completion")
      let w = WKWebView(frame: self.view.bounds, configuration: conf)
      w.navigationDelegate = self
      self.web = w
      self.loaded = self.callback(cb)
      w.loadHTMLString(html, baseURL: nil)
    }
    set("webLoad", webLoad)
    let webEval: @convention(block) (String, Bool, JSValue) -> Void = { js, useCallback, cb in self.eval(js, useCallback, self.callback(cb)) }
    set("webEval", webEval)
    let webPresent: @convention(block) (JSValue) -> Void = { cb in
      self.presented = self.callback(cb)
      let vc = UIViewController()
      vc.view = self.web!
      self.present(vc, animated: false)   // a sheet, like WebView.present(false)
    }
    set("webPresent", webPresent)
    return h
  }

  func eval(_ js: String, _ useCallback: Bool, _ done: @escaping Done) {
    guard let web = web else { return done("no screen is open", nil) }
    if useCallback {
      nextId += 1
      waiting[nextId] = done
      web.evaluateJavaScript("(function () { var completion = function (v) { webkit.messageHandlers.completion.postMessage([\(nextId), v]); };\n\(js)\n})(); 0") { _, e in
        if let e = e { done(e.localizedDescription, nil) }
      }
    } else {
      web.evaluateJavaScript(js) { v, e in done(e.map { "\($0)" }, v) }
    }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { loaded?(nil, nil); loaded = nil }

  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
    guard let a = m.body as? [Any], let id = a[0] as? Int else { return }
    waiting.removeValue(forKey: id)?(nil, a[1])
  }

  func start() {
    try? fm.removeItem(atPath: docs)
    try! fm.createDirectory(atPath: docs, withIntermediateDirectories: true)
    try! fm.createDirectory(atPath: shots, withIntermediateDirectories: true)
    let c = newContext()
    let p = JSValue(newObjectIn: c)!
    func set(_ name: String, _ block: Any) { p.setObject(block, forKeyedSubscript: name as NSString) }
    let run: @convention(block) (String, String, JSValue) -> Void = { code, opts, cb in
      let s = self.newContext()
      s.setObject(self.makeHost(s), forKeyedSubscript: "host" as NSString)
      s.evaluateScript(self.source("test/e2e/shim.js"))
      let done = self.callback(cb)
      let fin: @convention(block) (JSValue, JSValue) -> Void = { e, v in
        done(e.isNull ? nil : e.toString(), v.isNull ? nil : v.toString())
      }
      s.objectForKeyedSubscript("__run")!.call(withArguments: [code, opts, JSValue(object: fin, in: s)!])
    }
    set("run", run)
    let text: @convention(block) (String) -> String = { self.source($0) }
    set("text", text)
    let data: @convention(block) (String) -> Any = { (try? String(contentsOfFile: self.docs + "/" + $0, encoding: .utf8)) ?? NSNull() }
    set("data", data)
    let offline: @convention(block) (Bool) -> Void = { self.offline = $0 }
    set("offline", offline)
    let page: @convention(block) (String, JSValue) -> Void = { js, cb in self.eval(js, false, self.callback(cb)) }
    set("page", page)
    let closePage: @convention(block) (JSValue) -> Void = { cb in
      let done = self.callback(cb)
      self.dismiss(animated: false) { self.presented?(nil, nil); done(nil, nil) }
    }
    set("closePage", closePage)
    let sleep: @convention(block) (Double, JSValue) -> Void = { ms, cb in
      let done = self.callback(cb)
      DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000) { done(nil, nil) }
    }
    set("sleep", sleep)
    let shot: @convention(block) (String, JSValue) -> Void = { name, cb in
      let done = self.callback(cb)
      self.web!.takeSnapshot(with: nil) { image, e in
        if let d = image?.pngData() { try? d.write(to: URL(fileURLWithPath: self.shots + "/ios-\(name).png")) }
        done(e?.localizedDescription, nil)
      }
    }
    set("shot", shot)
    let log: @convention(block) (String) -> Void = { print("  " + $0); fflush(stdout) }
    set("log", log)
    let end: @convention(block) (Int32) -> Void = { self.finish($0 == 0 ? 0 : 1) }
    set("end", end)
    c.setObject(p, forKeyedSubscript: "native" as NSString)
    print("OpenIntake on a new iPhone (iOS \(UIDevice.current.systemVersion))")
    c.evaluateScript(source("test/e2e/journey.js") + """
      ;(function () {
        const wait = (name, ...a) => new Promise((ok, no) => native[name](...a, (e, v) => (e ? no(new Error(e)) : ok(v))));
        const phone = Object.assign({}, native, {
          run: async (code, opts) => JSON.parse(await wait('run', code, JSON.stringify(opts || {}))),
          page: js => wait('page', js), closePage: () => wait('closePage'), sleep: ms => wait('sleep', ms), shot: n => wait('shot', n),
        });
        journey(phone).then(n => native.end(n), e => { native.log('FAIL ' + e.message + '\\n' + e.stack); native.end(1); });
      })();
      """)
  }
}

final class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?
  func application(_ app: UIApplication, didFinishLaunchingWithOptions o: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    window = UIWindow(frame: UIScreen.main.bounds)
    window!.rootViewController = Host()
    window!.makeKeyAndVisible()
    return true
  }
}

UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(AppDelegate.self))
